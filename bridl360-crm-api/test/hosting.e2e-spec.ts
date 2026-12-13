import { boot, SITE_KEY, type Ctx } from './helpers.js';

// How the API runs in the cloud: behind Vercel (which serves the CRM page) and the host's load balancer.
let ctx: Ctx;
beforeAll(async () => {
  process.env.TRUST_PROXY = '2';
  ctx = await boot();
});
afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await ctx?.app.close();
});

describe('cloud hosting', () => {
  it('hands the CRM page its settings as a script', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/v1/client-config' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.body).toBe(`window.B360 = ${JSON.stringify({ siteKey: SITE_KEY })};\n`);
  });

  it('records the visitor address from behind two proxies, not one the visitor made up', async () => {
    // A forged address from the visitor, then the visitor as Vercel saw it, then Vercel as the load balancer saw it.
    const res = await ctx.app.inject({
      method: 'POST', url: '/v1/auth/login',
      headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 76.76.21.9' },
      remoteAddress: '10.0.0.5',
      payload: { email: ctx.users.kiran.email, password: ctx.users.kiran.password },
    });
    expect(res.statusCode).toBe(200);
    const row = await ctx.db.selectFrom('audit_log').select('ip').where('action', '=', 'auth.login').orderBy('id', 'desc').executeTakeFirstOrThrow();
    expect(String(row.ip)).toBe('203.0.113.7');
  });
});
