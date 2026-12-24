import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SessionUser } from "@/lib/auth/guards";
import { requireAdminApi } from "@/lib/admin/authz";
import {
  authorizeDesignDelete,
  deleteSavedDesign,
  isLibraryDesign,
} from "@/lib/studio/delete-design";

type Row = Record<string, unknown>;

function createMemorySupabase(seed: {
  designs?: Row[];
  assets?: Row[];
  orderItems?: Row[];
}) {
  const tables: Record<string, Row[]> = {
    designs: (seed.designs ?? []).map((row) => structuredClone(row)),
    uploaded_assets: (seed.assets ?? []).map((row) => structuredClone(row)),
    order_items: (seed.orderItems ?? []).map((row) => structuredClone(row)),
  };
  const removedStorage: Array<{ bucket: string; paths: string[] }> = [];

  function from(table: string) {
    const store = () => {
      if (!tables[table]) tables[table] = [];
      return tables[table];
    };
    const filters: Array<(row: Row) => boolean> = [];
    let pendingUpdate: Row | null = null;
    let pendingDelete = false;
    let limitCount: number | null = null;

    const apply = () => store().filter((row) => filters.every((fn) => fn(row)));

    const query: Record<string, unknown> = {};
    const self = () => query;
    query.select = self;
    query.eq = (col: string, val: unknown) => {
      filters.push((row) => row[col] === val);
      return query;
    };
    query.in = (col: string, vals: unknown[]) => {
      filters.push((row) => vals.includes(row[col]));
      return query;
    };
    query.neq = (col: string, val: unknown) => {
      filters.push((row) => row[col] !== val);
      return query;
    };
    query.limit = (n: number) => {
      limitCount = n;
      return query;
    };
    query.update = (patch: Row) => {
      pendingUpdate = patch;
      return query;
    };
    query.delete = () => {
      pendingDelete = true;
      return query;
    };
    query.maybeSingle = async () => {
      const rows = apply();
      return { data: rows[0] ?? null, error: null };
    };
    query.then = (
      resolve: (value: { data: Row[] | null; error: null }) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => {
      if (pendingUpdate) {
        for (const row of apply()) Object.assign(row, pendingUpdate);
        return Promise.resolve({ data: apply(), error: null }).then(
          resolve,
          reject,
        );
      }
      if (pendingDelete) {
        const keep = store().filter((row) => !filters.every((fn) => fn(row)));
        tables[table] = keep;
        return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      }
      let rows = apply();
      if (limitCount != null) rows = rows.slice(0, limitCount);
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    };
    return query;
  }

  return {
    tables,
    removedStorage,
    from,
    storage: {
      from(bucket: string) {
        return {
          remove: async (paths: string[]) => {
            removedStorage.push({ bucket, paths });
            return { data: paths, error: null };
          },
        };
      },
    },
  };
}

const customer: SessionUser = {
  id: "customer-1",
  email: "customer@example.com",
  role: "customer",
};
const other: SessionUser = {
  id: "customer-2",
  email: "other@example.com",
  role: "customer",
};
const owner: SessionUser = {
  id: "owner-1",
  email: "owner@example.com",
  role: "owner",
};

describe("design delete rules", () => {
  it("requires sign-in and lets a customer delete only their own design", () => {
    expect(authorizeDesignDelete(null, customer.id).ok).toBe(false);
    const unsigned = authorizeDesignDelete(null, customer.id);
    if (!unsigned.ok) expect(unsigned.status).toBe(401);

    expect(authorizeDesignDelete(customer, customer.id).ok).toBe(true);

    const foreign = authorizeDesignDelete(customer, other.id);
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.status).toBe(404);
      expect(foreign.code).toBe("not_found");
    }

    expect(authorizeDesignDelete(owner, customer.id).ok).toBe(true);
  });

  it("keeps archived designs out of the library", () => {
    expect(isLibraryDesign("approved")).toBe(true);
    expect(isLibraryDesign("archived")).toBe(false);
  });

  it("requires confirmation before deleting", async () => {
    const supabase = createMemorySupabase({
      designs: [
        {
          id: "design-1",
          user_id: customer.id,
          status: "approved",
          approved_asset_id: "asset-1",
          configuration: {},
        },
      ],
    });
    const denied = await deleteSavedDesign(supabase as never, {
      user: customer,
      designId: "design-1",
      confirm: false,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("confirm_required");
    expect(supabase.tables.designs).toHaveLength(1);
  });

  it("lets a customer delete their unused design and leave the other design", async () => {
    const supabase = createMemorySupabase({
      designs: [
        {
          id: "design-keep",
          user_id: customer.id,
          status: "approved",
          approved_asset_id: "asset-keep",
          configuration: { latestAssetId: "asset-keep" },
        },
        {
          id: "design-old",
          user_id: customer.id,
          status: "needs_review",
          approved_asset_id: "asset-old",
          configuration: { latestAssetId: "asset-old" },
        },
      ],
      assets: [
        {
          id: "asset-keep",
          design_id: "design-keep",
          storage_bucket: "ai-outputs",
          storage_path: "customer-1/keep.png",
        },
        {
          id: "asset-old",
          design_id: "design-old",
          storage_bucket: "ai-outputs",
          storage_path: "customer-1/old.png",
        },
      ],
    });

    const result = await deleteSavedDesign(supabase as never, {
      user: customer,
      designId: "design-old",
      confirm: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.keptForOrder).toBe(false);
    expect(supabase.tables.designs.map((row) => row.id)).toEqual(["design-keep"]);
    expect(supabase.tables.uploaded_assets.map((row) => row.id)).toEqual([
      "asset-keep",
    ]);
    expect(supabase.removedStorage).toEqual([
      { bucket: "ai-outputs", paths: ["customer-1/old.png"] },
    ]);
  });

  it("blocks a customer from deleting another customer's design", async () => {
    const supabase = createMemorySupabase({
      designs: [
        {
          id: "design-1",
          user_id: other.id,
          status: "approved",
          approved_asset_id: null,
          configuration: {},
        },
      ],
    });
    const denied = await deleteSavedDesign(supabase as never, {
      user: customer,
      designId: "design-1",
      confirm: true,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.status).toBe(404);
    expect(supabase.tables.designs).toHaveLength(1);
  });

  it("lets the owner delete a customer's unused design", async () => {
    const supabase = createMemorySupabase({
      designs: [
        {
          id: "design-1",
          user_id: customer.id,
          status: "approved",
          approved_asset_id: "asset-1",
          configuration: {},
        },
      ],
      assets: [
        {
          id: "asset-1",
          design_id: "design-1",
          storage_bucket: "ai-outputs",
          storage_path: "customer-1/one.png",
        },
      ],
    });
    const result = await deleteSavedDesign(supabase as never, {
      user: owner,
      designId: "design-1",
      confirm: true,
    });
    expect(result.ok).toBe(true);
    expect(supabase.tables.designs).toHaveLength(0);
  });

  it("keeps artwork when an existing order still needs the design", async () => {
    const supabase = createMemorySupabase({
      designs: [
        {
          id: "design-ordered",
          user_id: customer.id,
          status: "approved",
          approved_asset_id: "asset-ordered",
          configuration: { latestAssetId: "asset-ordered" },
        },
      ],
      assets: [
        {
          id: "asset-ordered",
          design_id: "design-ordered",
          storage_bucket: "ai-outputs",
          storage_path: "customer-1/ordered.png",
        },
      ],
      orderItems: [{ id: "item-1", design_id: "design-ordered" }],
    });

    const result = await deleteSavedDesign(supabase as never, {
      user: customer,
      designId: "design-ordered",
      confirm: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.keptForOrder).toBe(true);
    expect(supabase.tables.designs).toHaveLength(1);
    expect(supabase.tables.designs[0]?.status).toBe("archived");
    expect(supabase.tables.uploaded_assets).toHaveLength(1);
    expect(supabase.removedStorage).toHaveLength(0);
    expect(supabase.tables.order_items[0]?.design_id).toBe("design-ordered");
  });
});

describe("design delete surfaces", () => {
  const src = join(__dirname, "..");

  it("asks the customer and the owner to confirm a delete", () => {
    const customerUi = readFileSync(
      join(src, "components/account/designs-client.tsx"),
      "utf8",
    );
    const adminUi = readFileSync(
      join(src, "components/admin/designs-admin.tsx"),
      "utf8",
    );
    const studioUi = readFileSync(
      join(src, "components/studio/studio-client.tsx"),
      "utf8",
    );
    expect(customerUi).toMatch(/window\.confirm/);
    expect(adminUi).toMatch(/window\.confirm/);
    expect(studioUi).toMatch(/window\.confirm/);
    expect(customerUi).toMatch(/confirm: true/);
    expect(adminUi).toMatch(/confirm: true/);
  });

  it("keeps admin design delete owner-only", () => {
    expect(requireAdminApi(null).ok).toBe(false);
    expect(requireAdminApi(customer).ok).toBe(false);
    expect(requireAdminApi(owner).ok).toBe(true);
    const route = readFileSync(
      join(src, "app/api/admin/designs/[id]/route.ts"),
      "utf8",
    );
    expect(route).toMatch(/requireAdminApi/);
  });

  it("does not add a customer download of generated images on delete", () => {
    const customerUi = readFileSync(
      join(src, "components/account/designs-client.tsx"),
      "utf8",
    );
    expect(customerUi).not.toMatch(/download=/i);
  });
});
