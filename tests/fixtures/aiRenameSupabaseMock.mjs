export const supabaseConfig = { url: 'https://project.supabase.co', publishableKey: 'sb_publishable_test', uploadBucket: 'test' };
// globalThis.__aiRenameSession: undefined → signed in, null → no session.
// globalThis.__aiAccessRpc(name): answer for supabase.rpc (default: all naming models).
// globalThis.__watermarkStores: optional array of team store rows for multi-store UI tests.
function storesTableMock() {
  const getList = () => (Array.isArray(globalThis.__watermarkStores) ? globalThis.__watermarkStores : []);
  const setList = (next) => { globalThis.__watermarkStores = next; };

  return {
    select() {
      const chain = {
        order() { return chain; },
        then(resolve, reject) {
          return Promise.resolve({ data: [...getList()], error: globalThis.__watermarkStoresError ?? null }).then(resolve, reject);
        },
      };
      return chain;
    },
    insert(payload) {
      const row = {
        id: payload.id || `store-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...payload,
      };
      setList([...getList(), row]);
      return {
        select: () => ({ single: async () => ({ data: row, error: null }) }),
      };
    },
    update(payload) {
      return {
        eq(_col, id) {
          let updated = null;
          setList(getList().map((row) => {
            if (row.id !== id) return row;
            updated = { ...row, ...payload, updated_at: new Date().toISOString() };
            return updated;
          }));
          return {
            select: () => ({ single: async () => ({ data: updated, error: updated ? null : { message: 'Not found' } }) }),
          };
        },
      };
    },
    delete() {
      return {
        eq: async (_col, id) => {
          setList(getList().filter((row) => row.id !== id));
          return { error: null };
        },
      };
    },
  };
}

export const supabase = {
  channel: () => {
    const channel = {
      on(_type, _filter, onInsert) { globalThis.__watermarkInsert = onInsert; return channel; },
      subscribe(onStatus) { onStatus('SUBSCRIBED'); return channel; },
    };
    return channel;
  },
  removeChannel: () => { globalThis.__watermarkInsert = null; globalThis.__watermarkUnsubscribed = true; },
  auth: {
    getSession: async () => ({
      data: { session: globalThis.__aiRenameSession === undefined ? { access_token: 'user-jwt' } : globalThis.__aiRenameSession },
    }),
  },
  storage: {
    from: (bucket) => ({
      upload: async (path) => ({ data: { path }, error: null }),
      remove: async () => ({ data: [], error: null }),
      getPublicUrl: (path) => ({ data: { publicUrl: `https://project.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
    }),
  },
  // watermark_image_counts inserts & watermark_stores CRUD.
  from: (table) => {
    if (table === 'watermark_stores') return storesTableMock();
    return { insert: async (rows) => { globalThis.__watermarkCountRows?.push(...rows); return { error: null }; } };
  },
  rpc: async (name, params) => {
    globalThis.__aiRpcCalls?.push({ name, params });
    return globalThis.__aiAccessRpc ? globalThis.__aiAccessRpc(name, params) : { data: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'], error: null };
  },
};
