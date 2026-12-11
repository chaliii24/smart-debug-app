const bridge = typeof window !== 'undefined' ? window.smartdebug : null;

export const api = bridge;

export function available() {
  return Boolean(bridge);
}

export function unwrap(response, fallback = 'Something went wrong.') {
  if (!response) return { ok: false, error: { message: fallback } };
  if (response.ok) return { ok: true, data: response.data };
  return {
    ok: false,
    error: {
      code: response.error?.code ?? 'ERROR',
      message: response.error?.message ?? fallback,
    },
  };
}

export async function call(method, fallback = 'Something went wrong.') {
  try {
    return unwrap(await method(), fallback);
  } catch (error) {
    return { ok: false, error: { code: 'IPC', message: error?.message ?? fallback } };
  }
}
