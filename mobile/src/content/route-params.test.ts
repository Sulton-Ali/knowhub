import { firstParam } from './route-params';

describe('firstParam', () => {
  it('passes a plain string through', () => {
    expect(firstParam('salom-dunyo')).toBe('salom-dunyo');
  });

  it('takes the first entry of an array param', () => {
    expect(firstParam(['a', 'b'])).toBe('a');
  });

  it('passes undefined through', () => {
    expect(firstParam(undefined)).toBeUndefined();
  });
});
