// TEST TYPE: unit
// COVERS: app/page.tsx — root route redirect
// MUST FAIL BEFORE FIX: no — redirect to /login is already implemented

import { redirect } from 'next/navigation';
import RootPage from '../page';

jest.mock('next/navigation', () => ({
  redirect: jest.fn(),
}));

const mockRedirect = redirect as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe('Root page', () => {
  it('given the root route, when rendered, then it redirects to /login', () => {
    // Arrange — mockRedirect does not throw (unlike the real redirect())

    // Act
    RootPage();

    // Assert
    expect(mockRedirect).toHaveBeenCalledTimes(1);
    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });
});
