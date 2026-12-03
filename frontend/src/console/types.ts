export interface User {
  email: string;
}

export interface Organization {
  id: string;
  companyName: string;
}

export interface ConsoleMe {
  user: User;
  organization: Organization;
  organizations?: Organization[];
  role: string;
}

export interface ClientProfile {
  displayName: string | null;
  logoUrl: string | null;
  brandColor: string | null;
  companyName: string;
  email: string;
}

export interface Caller {
  keyId: string;
  scopes?: string[];
}

export interface Verification {
  id: string;
  email: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  resendCount: number;
  createdAt: string;
  expiresAt: string;
}

export interface Delivery {
  id: string;
  status: string;
  provider: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface Project {
  id: string;
  name: string;
  allowedOrigins: string[];
  createdAt: string;
}

export interface ApiKey {
  id: string;
  label: string;
  projectId: string | null;
  environment: string;
  scopes: string[];
  lastUsedAt: string | null;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  publicIdentifier: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface UsageSummary {
  counts: Record<string, number>;
}

export interface SeriesPoint {
  bucket: string;
  counts: Record<string, number>;
}

export interface UsageSeries {
  points: SeriesPoint[];
}

export type ChatTone = 'info' | 'success' | 'error';
