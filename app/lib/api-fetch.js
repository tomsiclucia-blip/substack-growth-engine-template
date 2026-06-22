export function apiFetch(path, options = {}) {
  return fetch(path, {
    ...options,
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.NEXT_PUBLIC_API_SECRET_KEY || '',
      ...(options.headers || {}),
    },
  });
}
