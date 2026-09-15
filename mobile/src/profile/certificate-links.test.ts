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
  it('accepts any https URL', () => {
    expect(isHttpUrl('https://minio.example.com/certs/abc.pdf?sig=xyz')).toBe(true);
  });

  it('accepts plain http only for a loopback/private dev host', () => {
    expect(isHttpUrl('http://localhost:9000/certs/abc.pdf')).toBe(true);
    expect(isHttpUrl('http://127.0.0.1:9000/certs/abc.pdf')).toBe(true);
    expect(isHttpUrl('http://10.0.2.2:9000/certs/abc.pdf')).toBe(true);
    expect(isHttpUrl('http://192.168.1.23:9000/certs/abc.pdf')).toBe(true);
  });

  it('rejects plain http for a real (non-loopback) host — never trust an unencrypted redirect target in production', () => {
    expect(isHttpUrl('http://minio.example.com/certs/abc.pdf?sig=xyz')).toBe(false);
  });

  it('rejects a non-http(s) scheme', () => {
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('file:///etc/passwd')).toBe(false);
  });

  it('rejects an unparseable string', () => {
    expect(isHttpUrl('not a url')).toBe(false);
  });
});
