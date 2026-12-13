import { MailerService } from '../src/common/mailer.service.js';
import { boot, login, type Ctx } from './helpers.js';

let ctx: Ctx;
let mailer: MailerService;
beforeAll(async () => {
  ctx = await boot();
  mailer = ctx.app.get(MailerService);
});
afterAll(async () => {
  await ctx.app.close();
});

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
let ip = 0;
const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'POST', url, payload: payload as object, headers, remoteAddress: `10.9.0.${++ip}` });
const tokenOf = (url: string) => new URL(url.replace('#/', '')).searchParams.get('token')!;
/** "Forgot password" sends its email in the background; wait for it. */
async function nextMail(to: string) {
  for (let i = 0; i < 50; i++) {
    const m = mailer.outbox.findLast((x) => x.to === to);
    if (m) return m;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`no email to ${to}`);
}
const linkIn = (text: string) => text.match(/http\S+token=[\w-]+/)![0];
const signIn = (email: string, password: string) => post('/v1/auth/login', { email, password });

describe('forgot password', () => {
  it('answers the same for unknown and known emails, and only emails real accounts', async () => {
    mailer.outbox.length = 0;
    const unknown = await post('/v1/auth/forgot', { email: 'nobody@test.local' });
    const known = await post('/v1/auth/forgot', { email: 'KIRAN@test.local' });
    expect(unknown.statusCode).toBe(202);
    expect(known.statusCode).toBe(202);
    expect(unknown.json()).toEqual(known.json());
    await nextMail('kiran@test.local');
    expect(mailer.outbox.map((m) => m.to)).toEqual(['kiran@test.local']);
  });

  it('resets the password once, signs out old sessions and signs the person in', async () => {
    const old = await login(ctx, 'sravani');
    mailer.outbox.length = 0;
    await post('/v1/auth/forgot', { email: 'sravani@test.local' });
    const url = linkIn((await nextMail('sravani@test.local')).text);
    expect(url).toMatch(/^http:\/\/localhost:5180\/#\/reset\?token=/);
    const token = tokenOf(url);

    const check = await post('/v1/auth/reset/check', { token });
    expect(check.json()).toMatchObject({ name: 'Sravani', purpose: 'reset' });
    expect((await post('/v1/auth/reset', { token, password: 'short1' })).statusCode).toBe(400);

    const res = await post('/v1/auth/reset', { token, password: 'New-passphrase-77' });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.email).toBe('sravani@test.local');
    expect(String(res.headers['set-cookie'])).toMatch(/b360_rt=/);

    expect((await post('/v1/auth/reset', { token, password: 'Another-pass-88' })).statusCode).toBe(400);
    expect((await post('/v1/auth/refresh', undefined, { cookie: old.cookie })).statusCode).toBe(401);
    expect((await signIn('sravani@test.local', ctx.users.sravani.password)).statusCode).toBe(401);
    expect((await signIn('sravani@test.local', 'New-passphrase-77')).statusCode).toBe(200);
    ctx.users.sravani.password = 'New-passphrase-77';
  });

  it('rejects expired and made-up links', async () => {
    mailer.outbox.length = 0;
    await post('/v1/auth/forgot', { email: 'kiran@test.local' });
    const token = tokenOf(linkIn((await nextMail('kiran@test.local')).text));
    await ctx.db.updateTable('password_resets').set({ expires_at: new Date(Date.now() - 1000) }).where('user_id', '=', ctx.users.kiran.id).execute();
    expect((await post('/v1/auth/reset', { token, password: 'New-passphrase-77' })).statusCode).toBe(400);
    expect((await post('/v1/auth/reset/check', { token: 'x'.repeat(43) })).statusCode).toBe(400);
    expect((await post('/v1/auth/reset/check', { token: 'short' })).statusCode).toBe(400);
  });
});

describe('change password', () => {
  it('needs the current password, then keeps this device signed in and signs out the others', async () => {
    const other = await login(ctx, 'kiran');
    const { token } = await login(ctx, 'kiran');
    const wrong = await post('/v1/auth/password', { currentPassword: 'not-it-12345', newPassword: 'Fresh-password-12' }, auth(token));
    expect(wrong.statusCode).toBe(400);
    const weak = await post('/v1/auth/password', { currentPassword: ctx.users.kiran.password, newPassword: 'aaaaaaaaaaaa' }, auth(token));
    expect(weak.statusCode).toBe(400);

    const ok = await post('/v1/auth/password', { currentPassword: ctx.users.kiran.password, newPassword: 'Fresh-password-12' }, auth(token));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().accessToken).toBeTruthy();
    const fresh = String(ok.headers['set-cookie']);
    expect((await post('/v1/auth/refresh', undefined, { cookie: other.cookie })).statusCode).toBe(401);
    expect((await post('/v1/auth/refresh', undefined, { cookie: fresh })).statusCode).toBe(200);
    expect((await signIn('kiran@test.local', 'Fresh-password-12')).statusCode).toBe(200);
    ctx.users.kiran.password = 'Fresh-password-12';
  });

  it('needs to be signed in', async () => {
    expect((await post('/v1/auth/password', { currentPassword: 'a', newPassword: 'Fresh-password-12' })).statusCode).toBe(401);
  });
});

describe('team accounts (admin)', () => {
  it('invites a new member, who chooses their own password', async () => {
    const { token } = await login(ctx, 'admin');
    mailer.outbox.length = 0;
    const res = await post('/v1/users', { name: 'Ravi Teja', email: 'Ravi@test.local', role: 'sales' }, auth(token));
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.password_set_at).toBeNull();
    // Email isn't configured in tests, so the admin gets the link to pass on.
    expect(body.invite.emailed).toBe(false);
    expect(body.invite.link).toMatch(/#\/welcome\?token=/);
    expect(mailer.outbox[0]!.subject).toMatch(/account/i);

    const check = await post('/v1/auth/reset/check', { token: tokenOf(body.invite.link) });
    expect(check.json()).toMatchObject({ name: 'Ravi Teja', email: 'ravi@test.local', purpose: 'invite' });
    const accepted = await post('/v1/auth/reset', { token: tokenOf(body.invite.link), password: 'Ravi-chose-this-1' });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().user.role).toBe('sales');
    const row = await ctx.db.selectFrom('users').select('password_set_at').where('email', '=', 'ravi@test.local').executeTakeFirstOrThrow();
    expect(row.password_set_at).not.toBeNull();
  });

  it('gives no leads to someone who has not accepted their invite yet', async () => {
    const { token } = await login(ctx, 'admin');
    const pending = (await post('/v1/users', { name: 'Pending Person', email: 'pending@test.local', role: 'sales' }, auth(token))).json();
    const ids: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await post('/v1/leads', { name: `Round robin ${i}`, phone: `98765111${i}0`, source: 'manual' }, auth(token));
      expect(res.statusCode).toBe(201);
      ids.push(res.json().id);
    }
    const assignees = await ctx.db.selectFrom('leads').select('assigned_to').where('id', 'in', ids).execute();
    expect(assignees.every((a) => a.assigned_to)).toBe(true);
    expect(assignees.map((a) => a.assigned_to)).not.toContain(pending.id);
  });

  it('sends a reset link that replaces any earlier one; the current password still works until it is used', async () => {
    const { token } = await login(ctx, 'admin');
    const first = (await post(`/v1/users/${ctx.users.kiran.id}/password-link`, undefined, auth(token))).json();
    const second = await post(`/v1/users/${ctx.users.kiran.id}/password-link`, undefined, auth(token));
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ purpose: 'reset', emailed: false });
    expect((await post('/v1/auth/reset/check', { token: tokenOf(first.link) })).statusCode).toBe(400);
    expect((await post('/v1/auth/reset/check', { token: tokenOf(second.json().link) })).statusCode).toBe(200);
    expect((await signIn('kiran@test.local', ctx.users.kiran.password)).statusCode).toBe(200);
  });

  it('only lets admins manage accounts', async () => {
    const { token } = await login(ctx, 'kiran');
    expect((await post(`/v1/users/${ctx.users.sravani.id}/password-link`, undefined, auth(token))).statusCode).toBe(403);
    expect((await post('/v1/users', { name: 'X', email: 'x2@test.local', role: 'admin' }, auth(token))).statusCode).toBe(403);
  });

  it('deactivating someone signs them out and cancels their open links', async () => {
    const { token } = await login(ctx, 'admin');
    const s = await login(ctx, 'sravani');
    const link = (await post(`/v1/users/${ctx.users.sravani.id}/password-link`, undefined, auth(token))).json().link;
    const off = await ctx.app.inject({ method: 'PATCH', url: `/v1/users/${ctx.users.sravani.id}`, headers: auth(token), payload: { active: false } });
    expect(off.statusCode).toBe(200);
    expect((await post('/v1/auth/refresh', undefined, { cookie: s.cookie })).statusCode).toBe(401);
    expect((await post('/v1/auth/reset', { token: tokenOf(link), password: 'Sneaky-pass-99' })).statusCode).toBe(400);
    expect((await signIn('sravani@test.local', ctx.users.sravani.password)).statusCode).toBe(401);
    expect((await post(`/v1/users/${ctx.users.sravani.id}/password-link`, undefined, auth(token))).statusCode).toBe(400);
    await ctx.app.inject({ method: 'PATCH', url: `/v1/users/${ctx.users.sravani.id}`, headers: auth(token), payload: { active: true } });
    expect((await signIn('sravani@test.local', ctx.users.sravani.password)).statusCode).toBe(200);
  });
});
