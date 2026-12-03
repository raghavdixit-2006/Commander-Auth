import type { ReactNode } from 'react';
import { createContext, useCallback, useContext } from 'react';
import { type ApiClient, ApiError } from '../shared/api.js';
import type { Caller, ClientProfile } from './types.js';

export type Mode = '' | 'session' | 'key';
export type ToastTone = 'info' | 'success' | 'error';

export interface ConsoleContextValue {
  client: ApiClient;
  mode: Mode;
  role: string | null;
  profile: ClientProfile | null;
  setProfile: (profile: ClientProfile | null) => void;
  caller: Caller | null;
  setCaller: (caller: Caller | null) => void;
  newKey: string | null;
  setNewKey: (key: string | null) => void;
  refresh: () => void;
  actionsHost: HTMLDivElement | null;
  overviewRange: number;
  setOverviewRange: (range: number) => void;
  verificationStatus: string;
  setVerificationStatus: (status: string) => void;
  toast: (message: string, tone?: ToastTone) => void;
  unauthorized: (message: string) => void;
  canManageProjects: boolean;
  openDialog: (content: ReactNode) => void;
  closeDialog: () => void;
}

export const ConsoleContext = createContext<ConsoleContextValue | null>(null);

export function useConsole(): ConsoleContextValue {
  const value = useContext(ConsoleContext);

  if (value === null) {
    throw new Error('useConsole must be used inside the console provider');
  }

  return value;
}

/**
 * Shared 401 handling: the console signs out and returns to the auth card with
 * a message that matches the credential in use. Returns true when it handled
 * the error, so the caller can stop rendering a page-level failure.
 */
export function useApiFailure(): (error: unknown) => boolean {
  const { mode, unauthorized } = useConsole();

  return useCallback(
    (error: unknown): boolean => {
      if (error instanceof ApiError && error.status === 401) {
        unauthorized(
          mode === 'session'
            ? 'Your session expired. Sign in again.'
            : 'Your API key was rejected. Sign in again.',
        );
        return true;
      }

      return false;
    },
    [mode, unauthorized],
  );
}
