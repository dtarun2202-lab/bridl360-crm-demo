import type { Redis } from 'ioredis';
import { MailerService } from '../src/common/mailer.service.js';
import { REDIS } from '../src/common/tokens.js';
import { boot, login, type Ctx } from './helpers.js';

let ctx: Ctx;
let mail: MailerService;
beforeAll(async () => {
  ctx = await boot();
  mail = ctx.app.get(MailerService);
});
beforeEach(async () => {
  await (ctx.app.get(REDIS) as Redis).flushdb(); // sign-up requests are limited per address
  await ctx.db.deleteFrom('signup_requests').execute();
  await ctx.db.deleteFrom('users').where('email', 'like', '%@join.test').execute();
  mail.outbox.length = 0;
});
afterAll(async () => {
  await ctx?.app.close();
});

const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const ravi = { name: 'Ravi Kumar', email: 'Ravi@join.test', phone: '98765 43210', password: 'Joining-pass-42' };
const ask = (body: object = ravi) => ctx.app.inject({ method: 'POST', url: '/v1/auth/signup', payload: body });
const verify = (code: string, email = 'ravi@join.test') => ctx.app.inject({ method: 'POST', url: '/v1/auth/signup/verify', payload: { email, code } });
const codeIn = (text: string) => text.match(/\b(\d{6})\b/)![1];

describe('sales sign-up with an admin code', () => {
  it('emails the code to every admin, and the code lets the salesperson in as Sales', async () => {
    const res = await ask();
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ email: 'ravi@join.test' });

    // Only admins get it, by email and in their bell.
    expect(mail.outbox.map((m) => m.to)).toEqual([ctx.users.admin.email]);
    const email = mail.outbox[0];
    expect(email.subject).toContain('Ravi Kumar');
    expect(email.text).toContain('+919876543210');
    const code = codeIn(email.subject);
    const bell = await ctx.db.selectFrom('notifications').select(['user_id', 'title']).where('kind', '=', 'signup_request').execute();
    expect(bell).toEqual([{ user_id: ctx.users.admin.id, title: `Ravi Kumar wants to join as Sales: code ${code}` }]);

    // Waiting: signing in says so instead of "wrong password".
    const early = await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: ravi.email, password: ravi.password } });
    expect(early.statusCode).toBe(403);
    expect(early.json().code).toBe('signup_pending');
    // A stranger guessing the password for that email learns nothing.
    const guess = await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: ravi.email, password: 'Wrong-pass-123' } });
    expect(guess.statusCode).toBe(401);

    // The admin sees it on the Sales Team page.
    const { token } = await login(ctx, 'admin');
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/users/signup-requests', headers: auth(token) });
    expect(list.json()).toMatchObject([{ name: 'Ravi Kumar', email: 'ravi@join.test', phone: '+919876543210', code }]);
    const sales = await login(ctx, 'kiran');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/users/signup-requests', headers: auth(sales.token) })).statusCode).toBe(403);

    const ok = await verify(code);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user).toMatchObject({ name: 'Ravi Kumar', email: 'ravi@join.test', role: 'sales' });
    expect(String(ok.headers['set-cookie'])).toContain('b360_rt=');
    const u = await ctx.db.selectFrom('users').selectAll().where('email', '=', 'ravi@join.test').executeTakeFirstOrThrow();
    expect(u).toMatchObject({ role: 'sales', active: true, receives_leads: true, phone: '+919876543210' });
    expect(u.password_set_at).not.toBeNull();
    // Their own password works from now on, the request is gone, and the admin's alert is cleared.
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: ravi.email, password: ravi.password } })).statusCode).toBe(200);
    expect(await ctx.db.selectFrom('signup_requests').select('id').execute()).toEqual([]);
    const alert = await ctx.db.selectFrom('notifications').select('read_at').where('kind', '=', 'signup_request').executeTakeFirstOrThrow();
    expect(alert.read_at).not.toBeNull();
    // A used code can't be used again.
    expect((await verify(code)).statusCode).toBe(400);
  });

  it('drops the request after 5 wrong codes', async () => {
    await ask();
    const code = codeIn(mail.outbox[0].subject);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 4; i >= 1; i--) {
      const r = await verify(wrong);
      expect(r.statusCode).toBe(400);
      expect(r.json().message).toContain(`${i} ${i === 1 ? 'try' : 'tries'} left`);
    }
    expect((await verify(wrong)).json().message).toMatch(/Too many wrong codes/);
    expect((await verify(code)).json().message).toMatch(/No request is waiting/);
  });

  it('refuses emails that already have an account, bad details, and expired codes', async () => {
    expect((await ask({ ...ravi, email: ctx.users.kiran.email })).statusCode).toBe(409);
    expect((await ask({ ...ravi, phone: '12' })).statusCode).toBe(400);
    expect((await ask({ ...ravi, password: 'short' })).statusCode).toBe(400);
    expect((await ask({ ...ravi, role: 'admin' })).statusCode).toBe(400);

    await ask();
    const code = codeIn(mail.outbox[0].subject);
    await ctx.db.updateTable('signup_requests').set({ expires_at: new Date(Date.now() - 1000) }).execute();
    expect((await verify(code)).json().message).toMatch(/expired/);
  });

  it('asking again replaces the code, and an admin can reject a request', async () => {
    await ask();
    const first = codeIn(mail.outbox[0].subject);
    await ask();
    const second = codeIn(mail.outbox[1].subject);
    expect(await ctx.db.selectFrom('signup_requests').select('code').execute()).toEqual([{ code: second }]);
    if (first !== second) expect((await verify(first)).statusCode).toBe(400);

    const { token } = await login(ctx, 'admin');
    const [r] = (await ctx.app.inject({ method: 'GET', url: '/v1/users/signup-requests', headers: auth(token) })).json();
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/users/signup-requests/${r.id}`, headers: auth(token) })).statusCode).toBe(204);
    expect((await verify(second)).json().message).toMatch(/No request is waiting/);
    const audit = await ctx.db.selectFrom('audit_log').select('action').where('entity_id', '=', r.id).execute();
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['auth.signup_requested', 'user.signup_rejected']));
  });
});
