export interface AuthCredentials { email: string; password: string }
export interface SessionUser { id: string; email: string }
export interface Session {
  sessionToken: string;
  expiresAt: string;
  user: SessionUser;
  dataGeneration: number;
}
export interface LogoutResult { loggedOut: true }
