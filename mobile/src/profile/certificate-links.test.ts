jest.mock('../config', () => ({ WEB_URL: 'http://localhost:4200' }));

import { buildVerifyUrl, isHttpUrl } from './certificate-links';

describe('buildVerifyUrl', () => {
  it('builds ${WEB_URL}/verify/{code}', () => {
    expect(buildVerifyUrl('K7H2M9QX4T3B')).toBe('http://localhost:4200/verify/K7H2M9QX4T3B');
  });

  it('percent-encodes a code with characters unsafe in a URL path segment', () => {
    expect(buildVerifyUrl('AB CD')).toBe('http://localhost:4200/verify/AB%20CD');
  });
});

describe('isHttpUrl', () => {
  it('accepts https and http URLs', () => {
    expect(isHttpUrl('https://minio.example.com/certs/abc.pdf?sig=xyz')).toBe(true);
    expect(isHttpUrl('http://localhost:9000/certs/abc.pdf')).toBe(true);
  });

  it('rejects a non-http(s) scheme', () => {
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('file:///etc/passwd')).toBe(false);
  });
});
