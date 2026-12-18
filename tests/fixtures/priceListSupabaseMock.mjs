// Transport fixture for tests/priceListUI.test.mjs: records every query, never touches the network.
export const supabase = {
  rpc: (name, args) => Promise.resolve().then(() => globalThis.__priceRpc(name, args)),
  from(table) {
    const args = { table, filters: [], orders: [] };
    const request = {
      select(columns, options) { args.columns = columns; args.options = options; return request; },
      eq(key, value) { args.filters.push(['eq', key, value]); return request; },
      neq(key, value) { args.filters.push(['neq', key, value]); return request; },
      ilike(key, value) { args.filters.push(['ilike', key, value]); return request; },
      order(key, options) { args.orders.push([key, options?.ascending]); return request; },
      range(from, to) { args.range = [from, to]; return request; },
      limit(value) { args.limit = value; return request; },
      maybeSingle() { args.single = true; return request; },
      then(resolve, reject) { return Promise.resolve().then(() => globalThis.__priceTable(args)).then(resolve, reject); },
    };
    return request;
  },
};
