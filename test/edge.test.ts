const mockInvoke = jest.fn();
jest.mock('../src/lib/supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));

import { callVerifyFunction, FUNCTION_MISSING } from '../src/lib/edge';

const httpError = (status: number, body: unknown) => ({
  name: 'FunctionsHttpError',
  message: 'Edge Function returned a non-2xx status code',
  context: { status, json: async () => body },
});

beforeEach(() => mockInvoke.mockReset());

describe('calling the email function', () => {
  test('passes the answer through', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, photos: [] }, error: null });
    await expect(callVerifyFunction({ action: 'files' })).resolves.toEqual({ ok: true, photos: [] });
  });

  test('says in plain words when the function was never deployed', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: httpError(404, { code: 'NOT_FOUND', message: 'Requested function was not found' }) });
    await expect(callVerifyFunction({})).rejects.toThrow(FUNCTION_MISSING);
  });

  test('shows the function\'s own reason, never the raw "non-2xx" text', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: httpError(401, { ok: false, error: 'That passcode is not right.' }) });
    await expect(callVerifyFunction({})).rejects.toThrow('That passcode is not right.');
    mockInvoke.mockResolvedValue({ data: null, error: httpError(502, { ok: false, error: 'The email could not be sent just now.' }) });
    await expect(callVerifyFunction({})).rejects.toThrow('The email could not be sent just now.');
    mockInvoke.mockResolvedValue({ data: null, error: httpError(500, null) });
    await expect(callVerifyFunction({})).rejects.not.toThrow(/non-2xx/);
  });

  test('explains a lost connection', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: 'FunctionsFetchError', message: 'Failed to send a request' } });
    await expect(callVerifyFunction({})).rejects.toThrow(/Could not reach the server/);
  });

  test('an ok:false answer becomes an error', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: false, error: 'Decide the request first.' }, error: null });
    await expect(callVerifyFunction({})).rejects.toThrow('Decide the request first.');
  });
});
