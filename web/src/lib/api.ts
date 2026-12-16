/* ==========================================================================
   Elite Dev Garments — Real Posnic Express API Client
   - Cookie-first authentication (credentials: 'include')
   - Captures X-CSRF-TOKEN response header & reflects X-XSRF-TOKEN on writes
   - Sends active X-Branch-Id header
   - Pakistan-first formatters (PKR / Rs en-PK, Asia/Karachi PKT)
   ========================================================================== */

export interface AuthUser {
  _id: string;
  id?: string;
  name?: string;
  firstname?: string;
  lastname?: string;
  username?: string;
  email?: string;
  phone?: string;
  role?: string;
  usertype?: string;
  branch_id?: string;
  branch_access?: Array<{ branch_id?: string; branch?: { _id?: string; store_name?: string } }>;
  access?: Record<string, Record<string, boolean>>;
  image?: string;
  is_platform_super_admin?: boolean;
  tenant_id?: string;
  db_mode?: string;
  profile_defaults?: Record<string, string>;
  plan_type?: 'trial' | 'paid';
  trial_days?: number;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  trial_days_remaining?: number | null;
  is_trial_expired?: boolean;
}

export interface BranchItem {
  _id: string;
  store_name?: string;
  branch_name?: string;
  name?: string;
  store_address?: string;
  store_telephone?: string;
  store_email?: string;
  currency_symbol?: string;
  currency_code?: string;
  time_zone?: string;
  status?: string | boolean;
}

export interface ApiResponse<T = unknown> {
  ok: boolean;
  status: number;
  message: string;
  data: T;
  raw: Record<string, unknown>;
}

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export const PAKISTAN_PAYMENT_METHODS = [
  'Cash',
  'Card',
  'JazzCash',
  'Easypaisa',
  'Raast',
  'Bank Transfer',
] as const;

export type PakistanPaymentMethod = (typeof PAKISTAN_PAYMENT_METHODS)[number];

const BRANCH_STORAGE_KEY = 'edg_active_branch_id';
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const NON_BROADCAST_PATHS = /^\/?(?:api\/)?(?:auth|users\/login|users\/logout|users\/me|csrf)/i;

import { emitDataChanged } from '@/lib/useRealtimeRefresh';
import {
  enqueueOfflineMutation,
  getCachedGetResponse,
  setCachedGetResponse,
  updateServerSyncHeaders,
} from '@/lib/offlineSync';

let csrfToken: string | null = null;
let activeBranchId: string | null = null;

try {
  const storedBranch = localStorage.getItem(BRANCH_STORAGE_KEY);
  activeBranchId = storedBranch && storedBranch !== '[object Object]' ? storedBranch : null;
  if (storedBranch === '[object Object]') {
    localStorage.removeItem(BRANCH_STORAGE_KEY);
  }
} catch {
  activeBranchId = null;
}

function extractIdString(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed && trimmed !== '[object Object]' ? trimmed : null;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.$oid === 'string' && obj.$oid.trim()) return obj.$oid.trim();
    if (typeof obj._id === 'string' && obj._id.trim()) return obj._id.trim();
    if (typeof obj.id === 'string' && obj.id.trim()) return obj.id.trim();
  }
  return null;
}

export function getActiveBranchId(): string | null {
  return activeBranchId;
}

export function setActiveBranchId(branchId: string | null): void {
  activeBranchId = branchId ? String(branchId) : null;
  try {
    if (activeBranchId) {
      localStorage.setItem(BRANCH_STORAGE_KEY, activeBranchId);
    } else {
      localStorage.removeItem(BRANCH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

export function clearSessionClientState(): void {
  csrfToken = null;
}

function captureCsrfFromResponse(res: Response): void {
  const headerToken = res.headers.get('X-CSRF-TOKEN') || res.headers.get('x-csrf-token');
  if (headerToken) {
    csrfToken = headerToken;
  }
}

function buildUrl(path: string, query?: Record<string, string | number | boolean | undefined | null>): string {
  const normalized = path.startsWith('/api') || path.startsWith('http') ? path : `/api${path.startsWith('/') ? '' : '/'}${path}`;
  if (!query) return normalized;
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, val]) => {
    if (val !== undefined && val !== null && val !== '') {
      params.set(key, String(val));
    }
  });
  const qs = params.toString();
  return qs ? `${normalized}${normalized.includes('?') ? '&' : '?'}${qs}` : normalized;
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  branchId?: string | null;
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestOptions = {}
): Promise<ApiResponse<T>> {
  const { body, query, branchId, headers: customHeaders, method = 'GET', ...rest } = options;
  const upperMethod = method.toUpperCase();
  const url = buildUrl(path, query);

  const headers = new Headers(customHeaders);
  headers.set('Accept', 'application/json');

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const effectiveBranch = branchId !== undefined ? branchId : activeBranchId;
  if (effectiveBranch && !headers.has('X-Branch-Id')) {
    headers.set('X-Branch-Id', effectiveBranch);
  }

  if (UNSAFE_METHODS.has(upperMethod) && csrfToken && !headers.has('X-XSRF-TOKEN')) {
    headers.set('X-XSRF-TOKEN', csrfToken);
  }

  const cacheKey = `${effectiveBranch || 'global'}:${url}`;
  const isCacheableGet = upperMethod === 'GET' && !NON_BROADCAST_PATHS.test(path) && !path.startsWith('/sync');
  const isQueueableWrite =
    (upperMethod === 'POST' || upperMethod === 'PUT' || upperMethod === 'PATCH') &&
    !isFormData &&
    !NON_BROADCAST_PATHS.test(path) &&
    !path.startsWith('/media') &&
    !path.startsWith('/superadmin') &&
    !path.startsWith('/sync');

  let response: Response;
  try {
    response = await fetch(url, {
      ...rest,
      method: upperMethod,
      credentials: 'include',
      headers,
      body:
        body === undefined
          ? undefined
          : isFormData
            ? (body as FormData)
            : JSON.stringify(body),
    });
  } catch (networkErr) {
    if (isCacheableGet) {
      const cached = getCachedGetResponse(cacheKey);
      if (cached) {
        return {
          ok: true,
          status: 200,
          message: 'Loaded from offline cache',
          data: cached.data as T,
          raw: cached.raw,
        };
      }
    }
    if (isQueueableWrite) {
      enqueueOfflineMutation({
        path,
        method: upperMethod as 'POST' | 'PUT' | 'PATCH',
        body,
        branchId: effectiveBranch,
      });
      emitDataChanged(path);
      return {
        ok: true,
        status: 202,
        message: 'Saved offline — will sync when connected.',
        data: { queuedOffline: true } as T,
        raw: { type: 'success', data: { queuedOffline: true } },
      };
    }
    throw networkErr;
  }

  captureCsrfFromResponse(response);
  updateServerSyncHeaders(response.headers.get('X-Sync-Mode'));

  let payload: Record<string, unknown> = {};
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  } else {
    const text = await response.text().catch(() => '');
    payload = text ? { message: text } : {};
  }

  const isEnvelopeError =
    payload.type === 'error' || payload.status === 'error' || payload.status === 'fail';
  const ok = response.ok && !isEnvelopeError;
  const message =
    (typeof payload.message === 'string' && payload.message) ||
    (Array.isArray(payload.data) && typeof payload.data[0] === 'string' ? payload.data[0] : '') ||
    (ok ? 'Success' : `Request failed (${response.status})`);

  if (!ok) {
    // If service worker returned offline 503 JSON, serve cached GET or queue write cleanly
    if (response.status === 503 && payload.offline === true) {
      if (isCacheableGet) {
        const cached = getCachedGetResponse(cacheKey);
        if (cached) {
          return {
            ok: true,
            status: 200,
            message: 'Loaded from offline cache',
            data: cached.data as T,
            raw: cached.raw,
          };
        }
      }
      if (isQueueableWrite) {
        enqueueOfflineMutation({
          path,
          method: upperMethod as 'POST' | 'PUT' | 'PATCH',
          body,
          branchId: effectiveBranch,
        });
        emitDataChanged(path);
        return {
          ok: true,
          status: 202,
          message: 'Saved offline — will sync when connected.',
          data: { queuedOffline: true } as T,
          raw: { type: 'success', data: { queuedOffline: true } },
        };
      }
    }
    throw new ApiError(message, response.status, payload.data ?? payload);
  }

  const resolvedData = (payload.data !== undefined ? payload.data : payload) as T;
  if (isCacheableGet) {
    setCachedGetResponse(cacheKey, resolvedData, payload);
  }
  if (UNSAFE_METHODS.has(upperMethod) && !NON_BROADCAST_PATHS.test(path)) {
    emitDataChanged(path);
  }
  return {
    ok: true,
    status: response.status,
    message,
    data: resolvedData,
    raw: payload,
  };
}

export const api = {
  get: <T = unknown>(path: string, query?: RequestOptions['query'], opts?: Omit<RequestOptions, 'query' | 'method'>) =>
    apiRequest<T>(path, { ...opts, method: 'GET', query }),
  post: <T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body' | 'method'>) =>
    apiRequest<T>(path, { ...opts, method: 'POST', body }),
  put: <T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body' | 'method'>) =>
    apiRequest<T>(path, { ...opts, method: 'PUT', body }),
  patch: <T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body' | 'method'>) =>
    apiRequest<T>(path, { ...opts, method: 'PATCH', body }),
  delete: <T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body' | 'method'>) =>
    apiRequest<T>(path, { ...opts, method: 'DELETE', body }),
};

/* ==========================================================================
   Auth & Branch Helpers
   ========================================================================== */

export async function loginWithCredentials(username: string, password: string): Promise<AuthUser> {
  try {
    const res = await api.post<Record<string, unknown>>('/users/verify', { username, password });
    const data = res.data || {};
    const userObj = (data.user || data) as AuthUser & { sid?: unknown };
    const resolvedId =
      extractIdString(userObj._id) || extractIdString(userObj.id) || extractIdString(userObj.sid);
    if (resolvedId) {
      userObj._id = resolvedId;
    }
    const defaultBranch =
      extractIdString(userObj.branch_id) ||
      extractIdString(data.branch_id) ||
      extractIdString(userObj.branch_access?.[0]?.branch_id) ||
      extractIdString(userObj.branch_access?.[0]?.branch?._id);
    if (defaultBranch) {
      setActiveBranchId(defaultBranch);
    }
    const hydrated = await fetchCurrentUser();
    return hydrated || userObj;
  } catch (err) {
    // Fallback to /api/auth/login if the input is an email and /users/verify rejected format or user lives in tenant_registry
    if (username.includes('@') && err instanceof ApiError && (err.status === 400 || err.status === 404)) {
      const res = await api.post<Record<string, unknown>>('/auth/login', {
        email: username,
        password,
      });
      const data = res.data || {};
      const userObj = (data.user || data) as AuthUser & { sid?: unknown };
      const resolvedId =
        extractIdString(userObj._id) || extractIdString(userObj.id) || extractIdString(userObj.sid);
      if (resolvedId) {
        userObj._id = resolvedId;
      }
      const defaultBranch =
        extractIdString(userObj.branch_id) ||
        extractIdString(data.branch_id) ||
        extractIdString(userObj.branch_access?.[0]?.branch_id) ||
        extractIdString(userObj.branch_access?.[0]?.branch?._id);
      if (defaultBranch && !getActiveBranchId()) {
        setActiveBranchId(defaultBranch);
      }
      return userObj;
    }
    throw err;
  }
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const normalizeUser = (raw: unknown): AuthUser | null => {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const candidate = ('user' in obj && obj.user && typeof obj.user === 'object'
      ? obj.user
      : obj) as AuthUser;
    const resolvedId = extractIdString(candidate._id) || extractIdString(candidate.id);
    if (resolvedId) {
      candidate._id = resolvedId;
    }
    if (!candidate._id && !candidate.id && !candidate.email && !candidate.username) {
      return null;
    }
    const branchId =
      extractIdString(candidate.branch_id) ||
      extractIdString(candidate.branch_access?.[0]?.branch_id) ||
      extractIdString(candidate.branch_access?.[0]?.branch?._id);
    if (branchId && !getActiveBranchId()) {
      setActiveBranchId(branchId);
    }
    return candidate;
  };

  try {
    const res = await api.get<Record<string, unknown>>('/users/me');
    const user = normalizeUser(res.data);
    if (user) return user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    // Non-401 fallback (e.g. legacy profile route edge case) to verify active cookie session
    try {
      const fallbackRes = await api.get<Record<string, unknown>>('/users/verify-token');
      return normalizeUser(fallbackRes.data);
    } catch {
      return null;
    }
  }
  return null;
}

export interface MediaUploadResult {
  url: string;
  public_id?: string;
  provider?: string;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

export async function uploadMediaImage(
  file: File,
  folder = 'garments'
): Promise<MediaUploadResult> {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('Please select a valid image file (PNG, JPG, WebP, or GIF).');
  }
  const MAX_BYTES = 3 * 1024 * 1024;
  if (file.size > MAX_BYTES) {
    throw new Error('Image must be 3 MB or smaller.');
  }
  const dataUrl = await readFileAsDataUrl(file);
  const res = await api.post<MediaUploadResult>('/media/upload', {
    dataUrl,
    folder,
  });
  const payload = res.data;
  if (!payload || typeof payload.url !== 'string' || !payload.url) {
    throw new Error('Upload completed without an image URL.');
  }
  return {
    url: payload.url,
    public_id: payload.public_id,
    provider: payload.provider,
  };
}

export async function logoutSession(): Promise<void> {
  try {
    await api.post('/users/logOut');
  } finally {
    clearSessionClientState();
    setActiveBranchId(null);
    try {
      localStorage.removeItem('posnic_active_branch_id');
    } catch {
      // Ignore storage errors
    }
  }
}

export async function fetchAccessibleBranches(): Promise<BranchItem[]> {
  try {
    const res = await api.get<unknown>('/branches/getBranchList');
    const data = res.data;
    if (Array.isArray(data)) return data as BranchItem[];
    if (data && typeof data === 'object' && Array.isArray((data as { branches?: unknown[] }).branches)) {
      return (data as { branches: BranchItem[] }).branches;
    }
    if (data && typeof data === 'object' && Array.isArray((data as { docs?: unknown[] }).docs)) {
      return (data as { docs: BranchItem[] }).docs;
    }
    return [];
  } catch {
    return [];
  }
}

export async function switchActiveBranch(branchId: string): Promise<void> {
  setActiveBranchId(branchId);
  try {
    await api.post('/users/changeBranch', { branch_id: branchId, branch: branchId });
  } catch {
    // Even if session branch switch returns non-200 on single-branch setup, X-Branch-Id header stays updated
  }
}

/* ==========================================================================
   Pakistan-First Formatters (PKR / Rs en-PK, Asia/Karachi PKT)
   ========================================================================== */

const pkrFormatter = new Intl.NumberFormat('en-PK', {
  maximumFractionDigits: 0,
});

const pkrDecimalFormatter = new Intl.NumberFormat('en-PK', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatPKR(value: number | string | null | undefined, showDecimals = false): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return 'Rs 0';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const formatted = showDecimals ? pkrDecimalFormatter.format(abs) : pkrFormatter.format(Math.round(abs));
  return `${sign}Rs ${formatted}`;
}

export function formatPKRCompact(value: number | string | null | undefined): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return 'Rs 0';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 10_000_000) return `${sign}Rs ${(abs / 10_000_000).toFixed(2)} Cr`;
  if (abs >= 100_000) return `${sign}Rs ${(abs / 100_000).toFixed(1)} Lac`;
  if (abs >= 1_000) return `${sign}Rs ${(abs / 1_000).toFixed(1)}k`;
  return formatPKR(num);
}

export function formatPKTDate(
  input: Date | string | number | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }
): string {
  if (!input) return '—';
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PK', {
    timeZone: 'Asia/Karachi',
    ...options,
  }).format(date);
}

export function normalizePaymentModeLabel(rawMode: string | null | undefined): string {
  const cleaned = String(rawMode || '').trim();
  if (!cleaned) return 'Cash';
  const lower = cleaned.toLowerCase();
  if (lower.includes('jazz')) return 'JazzCash';
  if (lower.includes('easy') || lower.includes('paisa')) return 'Easypaisa';
  if (lower.includes('raast')) return 'Raast';
  if (lower.includes('bank') || lower.includes('ibft') || lower.includes('transfer')) return 'Bank Transfer';
  if (lower.includes('card') || lower.includes('visa') || lower.includes('master')) return 'Card';
  if (lower.includes('cash')) return 'Cash';
  // Map any legacy non-PK digital wallet label cleanly to Digital Wallet
  if (/upi|gpay|phonepe|paytm|razorpay/.test(lower)) return 'Digital Wallet';
  return cleaned;
}

export function getUserDisplayName(user: AuthUser | null): string {
  if (!user) return 'Staff';
  const full = [user.firstname, user.lastname].filter(Boolean).join(' ').trim();
  return full || user.name || user.username || user.email || 'Staff';
}

export function getUserInitials(user: AuthUser | null): string {
  const name = getUserDisplayName(user);
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

/* ==========================================================================
   Platform Super Admin — Multi-Tenant Registry API (/api/superadmin/tenants)
   ========================================================================== */

export interface PlatformTenantProfileDefaults {
  phone?: string;
  city?: string;
  address?: string;
  website?: string;
  receipt_footer?: string;
  logo_url?: string;
}

export interface PlatformTenantItem {
  _id?: string;
  tenant_id: string;
  shop_name: string;
  owner_name: string;
  owner_email: string;
  status: 'active' | 'suspended';
  db_mode?: string;
  has_dedicated_uri?: boolean;
  uri_fingerprint?: string;
  profile_defaults?: PlatformTenantProfileDefaults;
  plan_type?: 'trial' | 'paid';
  trial_days?: number;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  trial_days_remaining?: number | null;
  is_trial_expired?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface PlatformTenantListResult {
  list: PlatformTenantItem[];
  total: number;
  page: number;
  limit: number;
  summary?: {
    total?: number;
    active?: number;
    suspended?: number;
    dedicated?: number;
  };
}

export interface CreatePlatformTenantInput {
  shop_name: string;
  owner_name: string;
  owner_email: string;
  password: string;
  mongodb_uri: string;
  status?: 'active' | 'suspended';
  profile_defaults?: PlatformTenantProfileDefaults;
  plan_type?: 'trial' | 'paid';
  trial_days?: number;
  trial_ends_at?: string | null;
}

export interface UpdatePlatformTenantInput {
  shop_name?: string;
  owner_name?: string;
  owner_email?: string;
  password?: string;
  mongodb_uri?: string;
  status?: 'active' | 'suspended';
  profile_defaults?: PlatformTenantProfileDefaults;
  plan_type?: 'trial' | 'paid';
  trial_days?: number;
  trial_ends_at?: string | null;
}

export interface TenantDbInspectionCounts {
  categories: number;
  products: number;
  items: number;
  customers: number;
  orders: number;
  sales: number;
  returns: number;
  expenses: number;
  suppliers: number;
  total: number;
}

export interface TestTenantUriResult {
  ok: boolean;
  dbName?: string;
  latencyMs?: number;
  message?: string;
  detectedSchema?: 'empty' | 'posnic' | 'legacy' | 'mixed';
  hasData?: boolean;
  counts?: TenantDbInspectionCounts;
}

export async function listPlatformTenants(params?: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
}): Promise<PlatformTenantListResult> {
  const res = await api.get<Record<string, unknown>>('/superadmin/tenants', {
    page: params?.page,
    limit: params?.limit,
    search: params?.search,
    status: params?.status || 'all',
  });
  const data = (res.data || {}) as Record<string, unknown>;
  const rawList = data.list || data.tenants || data.docs || data.items || (Array.isArray(res.data) ? res.data : []);
  const list = Array.isArray(rawList) ? (rawList as PlatformTenantItem[]) : [];
  const total = Number(data.total ?? data.totalDocs ?? list.length) || 0;
  return {
    list,
    total,
    page: Number(data.page ?? params?.page ?? 1) || 1,
    limit: Number(data.limit ?? params?.limit ?? 10) || 10,
    summary: data.summary as PlatformTenantListResult['summary'],
  };
}

export async function createPlatformTenant(
  payload: CreatePlatformTenantInput
): Promise<PlatformTenantItem> {
  const res = await api.post<Record<string, unknown>>('/superadmin/tenants', payload);
  const data = (res.data || {}) as Record<string, unknown>;
  return (data.tenant || data) as PlatformTenantItem;
}

export async function updatePlatformTenant(
  tenantId: string,
  payload: UpdatePlatformTenantInput
): Promise<PlatformTenantItem> {
  const res = await api.put<Record<string, unknown>>(
    `/superadmin/tenants/${encodeURIComponent(tenantId)}`,
    payload
  );
  const data = (res.data || {}) as Record<string, unknown>;
  return (data.tenant || data) as PlatformTenantItem;
}

export async function deletePlatformTenant(tenantId: string, password: string): Promise<void> {
  await api.delete(
    `/superadmin/tenants/${encodeURIComponent(tenantId)}`,
    { password },
    { headers: { 'X-Confirm-Password': password } }
  );
}

export async function testTenantMongoUri(mongodb_uri: string): Promise<TestTenantUriResult> {
  const res = await api.post<TestTenantUriResult>('/superadmin/tenants/test-uri', {
    mongodb_uri,
  });
  return res.data;
}

export interface PlatformTenantCredentials {
  tenant_id: string;
  owner_email: string;
  mongodb_uri: string;
  admin_password: string;
}

export async function getPlatformTenantCredentials(
  tenantId: string
): Promise<PlatformTenantCredentials> {
  const res = await api.get<PlatformTenantCredentials>(
    `/superadmin/tenants/${encodeURIComponent(tenantId)}/credentials`
  );
  return res.data;
}

export interface TenantExportBundle {
  format: 'elitedev-pos-bundle-v1';
  exported_at: string;
  source_tenant_id: string;
  shop_name: string;
  counts: Record<string, number>;
  data: {
    categories: unknown[];
    items: unknown[];
    customers: unknown[];
    suppliers: unknown[];
    sales: unknown[];
    expenses: unknown[];
    payment_fields: unknown[];
  };
}

export interface TenantImportCounts {
  categories: number;
  items: number;
  customers: number;
  suppliers: number;
  sales: number;
  expenses: number;
  payment_fields: number;
  total: number;
}

export interface TenantImportPreviewResult {
  dryRun: true;
  willImport: TenantImportCounts;
  alreadyPresent: TenantImportCounts;
  totalToImport: number;
  totalAlreadyPresent: number;
}

export interface TenantImportCommitResult {
  dryRun: false;
  imported: TenantImportCounts;
  skipped: TenantImportCounts;
}

export type TenantImportResult = TenantImportPreviewResult | TenantImportCommitResult;

export async function exportPlatformTenantData(
  tenantId: string
): Promise<{ bundle: TenantExportBundle; filename: string }> {
  const res = await api.get<TenantExportBundle>(
    `/superadmin/tenants/${encodeURIComponent(tenantId)}/export`
  );
  const rawObj = res.raw as Record<string, unknown>;
  const bundle =
    rawObj && rawObj.format === 'elitedev-pos-bundle-v1'
      ? (rawObj as unknown as TenantExportBundle)
      : res.data;
  const safeSlug = String(bundle.shop_name || tenantId || 'store')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const datePart = new Date().toISOString().slice(0, 10);
  return {
    bundle,
    filename: `${safeSlug || 'store'}-backup-${datePart}.json`,
  };
}

export async function importPlatformTenantData(
  tenantId: string,
  payload: {
    mode: 'uri' | 'bundle';
    sourceUri?: string;
    bundle?: unknown;
    dryRun?: boolean;
  }
): Promise<TenantImportResult> {
  const res = await api.post<TenantImportResult>(
    `/superadmin/tenants/${encodeURIComponent(tenantId)}/import`,
    payload
  );
  return res.data;
}

export interface TenantImportJobProgress {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  phase: string;
  processed: number;
  total: number;
  percent: number;
  imported: TenantImportCounts;
  skipped: TenantImportCounts;
  error?: string | null;
}

export async function startPlatformTenantImport(
  tenantId: string,
  payload: {
    mode: 'uri' | 'bundle';
    sourceUri?: string;
    bundle?: unknown;
  }
): Promise<{ jobId: string; total: number }> {
  const res = await api.post<{ jobId: string; total: number }>(
    `/superadmin/tenants/${encodeURIComponent(tenantId)}/import/start`,
    payload
  );
  return res.data;
}

export async function getPlatformTenantImportProgress(
  tenantId: string,
  jobId: string
): Promise<TenantImportJobProgress> {
  const res = await api.get<TenantImportJobProgress>(
    `/superadmin/tenants/${encodeURIComponent(tenantId)}/import/progress/${encodeURIComponent(jobId)}`
  );
  return res.data;
}
