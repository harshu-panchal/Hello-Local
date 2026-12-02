import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcrypt';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= 'test-secret-for-admin-login-verification-0123456789abcdef';

let Admin: any;
let loginWithPassword: any;
let verifyToken: any;
let origFindOne: any;

async function ensureLoaded() {
  if (!Admin) {
    Admin = (await import('../models/Admin')).default;
    ({ loginWithPassword } = await import('../modules/admin/controllers/adminAuthController'));
    ({ verifyToken } = await import('../services/jwtService'));
    origFindOne = Admin.findOne;
  }
}

afterEach(() => {
  if (Admin && origFindOne) {
    Admin.findOne = origFindOne;
  }
});

function mockRes() {
  const res: any = { statusCode: 200, body: null };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data: any) => {
    res.body = data;
    return res;
  };
  return res;
}

async function invokeLogin(body: Record<string, any>) {
  await ensureLoaded();
  const req: any = { body };
  const res = mockRes();
  await new Promise<void>((resolve, reject) => {
    const origJson = res.json;
    res.json = (data: any) => {
      origJson(data);
      resolve();
      return res;
    };
    Promise.resolve(loginWithPassword(req, res, (err: any) => (err ? reject(err) : resolve()))).catch(reject);
  });
  return res;
}

test('admin loginWithPassword rejects missing identifier or password with 400', async () => {
  const res1 = await invokeLogin({ identifier: '', password: '123456' });
  assert.equal(res1.statusCode, 400);
  assert.equal(res1.body.success, false);

  const res2 = await invokeLogin({ identifier: 'admin@hellolocal.com', password: '' });
  assert.equal(res2.statusCode, 400);
  assert.equal(res2.body.success, false);
});

test('admin loginWithPassword returns generic 401 for unknown user or wrong password', async () => {
  await ensureLoaded();
  const hash = await bcrypt.hash('123456', 4);
  Admin.findOne = () => ({
    select: async () => null,
  });
  const missingRes = await invokeLogin({ identifier: 'unknown@hellolocal.com', password: '123456' });
  assert.equal(missingRes.statusCode, 401);
  assert.equal(missingRes.body.message, 'Invalid email/mobile or password');

  Admin.findOne = () => ({
    select: async () => ({
      _id: '507f1f77bcf86cd799439011',
      email: 'admin@hellolocal.com',
      mobile: '9876543210',
      status: 'Active',
      password: hash,
      comparePassword: (cand: string) => bcrypt.compare(cand, hash),
    }),
  });
  const badPwdRes = await invokeLogin({ identifier: 'admin@hellolocal.com', password: 'wrong' });
  assert.equal(badPwdRes.statusCode, 401);
  assert.equal(badPwdRes.body.message, 'Invalid email/mobile or password');
});

test('admin loginWithPassword blocks inactive admin with 403 and issues no token', async () => {
  await ensureLoaded();
  const hash = await bcrypt.hash('123456', 4);
  Admin.findOne = () => ({
    select: async () => ({
      _id: '507f1f77bcf86cd799439011',
      email: 'suspended@hellolocal.com',
      mobile: '9876543210',
      role: 'Admin',
      status: 'Inactive',
      password: hash,
      comparePassword: (cand: string) => bcrypt.compare(cand, hash),
    }),
  });

  const res = await invokeLogin({ identifier: 'suspended@hellolocal.com', password: '123456' });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.success, false);
  assert.equal(res.body.data, undefined);
});

test('admin loginWithPassword authenticates active admin via email or mobile (+91 supported)', async () => {
  await ensureLoaded();
  const hash = await bcrypt.hash('123456', 4);
  const queries: any[] = [];
  Admin.findOne = (q: any) => {
    queries.push(q);
    return {
      select: async () => ({
        _id: '507f1f77bcf86cd799439011',
        firstName: 'Default',
        lastName: 'Admin',
        email: 'hellolocal.in@gmail.com',
        mobile: '9876543210',
        role: 'Super Admin',
        status: 'Active',
        authVersion: 2,
        password: hash,
        comparePassword: (cand: string) => bcrypt.compare(cand, hash),
      }),
    };
  };

  // Case-insensitive email login
  const emailRes = await invokeLogin({ identifier: 'Hellolocal.in@gmail.com', password: '123456' });
  assert.equal(emailRes.statusCode, 200);
  assert.equal(emailRes.body.success, true);
  assert.deepEqual(queries[0], { email: 'hellolocal.in@gmail.com' });
  assert.equal(emailRes.body.data.user.password, undefined);

  const decoded = verifyToken(emailRes.body.data.token);
  assert.equal(decoded.userType, 'Admin');
  assert.equal(decoded.role, 'Super Admin');
  assert.equal(decoded.sessionVersion, 2);

  // 10-digit mobile login
  const mobileRes = await invokeLogin({ identifier: '9876543210', password: '123456' });
  assert.equal(mobileRes.statusCode, 200);
  assert.deepEqual(queries[1], { mobile: '9876543210' });

  // +91 prefixed mobile login
  const intlMobileRes = await invokeLogin({ identifier: '+91 9876543210', password: '123456' });
  assert.equal(intlMobileRes.statusCode, 200);
  assert.deepEqual(queries[2], { mobile: '9876543210' });
});

test('AdminLogin frontend uses loginWithPassword without OTP or quick-login bypass', () => {
  const uiCode = fs.readFileSync(
    path.resolve('../frontend/src/modules/admin/pages/AdminLogin.tsx'),
    'utf8'
  );
  assert.match(uiCode, /loginWithPassword/);
  assert.ok(!/sendOTP|verifyOTP/.test(uiCode));
  assert.ok(!/handleHelloLocalLogin|handleSellerLogin/.test(uiCode));
});
