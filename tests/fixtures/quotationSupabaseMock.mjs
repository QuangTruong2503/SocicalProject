// Transport fixture for the Minh Triết quotation preview (scripts/previewQuotation.mjs).
// Forwards every call to handlers installed by tests/preview/quotation.jsx; never touches the network.
const thenable = (run) => {
  const request = {
    abortSignal() { return request; },
    then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject); },
  };
  return request;
};

export const supabase = {
  rpc: (name, args) => thenable(() => globalThis.__quotationRpc(name, args)),
  from(table) {
    const args = { table, filters: [], orders: [] };
    const request = {
      select(columns, options) { args.columns = columns; args.options = options; return request; },
      eq(key, value) { args.filters.push(['eq', key, value]); return request; },
      is(key, value) { args.filters.push(['is', key, value]); return request; },
      ilike(key, value) { args.filters.push(['ilike', key, value]); return request; },
      order(key, options) { args.orders.push([key, options?.ascending]); return request; },
      range(from, to) { args.range = [from, to]; return request; },
      limit(value) { args.limit = value; return request; },
      single() { args.single = true; return request; },
      maybeSingle() { args.single = true; return request; },
      abortSignal() { return request; },
      then(resolve, reject) { return Promise.resolve().then(() => globalThis.__quotationTable(args)).then(resolve, reject); },
    };
    return request;
  },
};
