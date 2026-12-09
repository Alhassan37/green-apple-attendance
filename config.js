// Backend: Supabase database functions (att_time, att_me, att_sync, att_admin).
// The publishable key is meant to be public; every function checks the employee link or the admin password.
self.GA_CONFIG = {
  url: 'https://girvojpjtnipiabxwuuf.supabase.co',
  key: 'sb_publishable_yJjHchDuznJ-_luLDcd4yg_A6FeuEb4',
};

async function gaRpc(fn, args) {
  const r = await fetch(`${self.GA_CONFIG.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: self.GA_CONFIG.key, 'content-type': 'application/json' },
    body: JSON.stringify(args || {}),
    cache: 'no-store',
  });
  if (!r.ok) throw new Error(`${fn} failed: ${r.status}`);
  return r.json();
}
