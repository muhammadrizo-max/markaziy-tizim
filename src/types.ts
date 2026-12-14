export type ProjectType = 'telegram_bot' | 'web_app' | 'website';
export type ProjectStatus = 'online' | 'offline' | 'locked';
export type KeyAccessLevel = 'READ_ONLY' | 'ADMIN_CONTROL';
export type AuditSeverity = 'INFO' | 'WARN' | 'CRITICAL';
export type AuditStatus = 'SUCCESS' | 'DENIED' | 'ERROR';

export type ManifestActionType = 'button' | 'toggle' | 'form';
export type ManifestHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type ManifestFieldType = 'text' | 'textarea' | 'number' | 'select' | 'boolean';

export interface ManifestFieldOption {
  label: string;
  value: string;
}

export interface ManifestField {
  name: string;
  label: string;
  type: ManifestFieldType;
  required?: boolean;
  placeholder?: string;
  defaultValue?: string | number | boolean;
  min?: number;
  max?: number;
  options?: ManifestFieldOption[];
}

export interface ManifestAction {
  id: string;
  type: ManifestActionType;
  label: string;
  description?: string;
  endpoint: string;
  method: ManifestHttpMethod;
  scope: KeyAccessLevel;
  stateKey?: string;
  currentValue?: boolean;
  confirmText?: string;
  variant?: 'default' | 'primary' | 'danger';
  fields?: ManifestField[];
}

export interface ProjectManifest {
  version: string;
  actions: ManifestAction[];
}

export interface SecurityState {
  killSwitchActive: boolean;
  activatedAt: string | null;
  reason: string | null;
  whitelistEnforced: boolean;
  usingEnvMasterKey: boolean;
  dbEngine: 'postgresql' | 'sqlite';
}

export interface AuthStatusResponse {
  setupRequired: boolean;
  authenticated: boolean;
  preAuthPending: boolean;
  adminUsername: string | null;
  clientIp: string;
  securityState: SecurityState;
}

export interface ProjectKeyMeta {
  exists: boolean;
  isActive: boolean;
  fingerprint: string | null;
  revokedAt: string | null;
}

export interface ProjectItem {
  id: number;
  name: string;
  type: ProjectType;
  apiBaseUrl: string;
  isSimulator: boolean;
  status: ProjectStatus;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  manifest: ProjectManifest | null;
  createdAt: string;
  keys: {
    readOnly: ProjectKeyMeta;
    adminControl: ProjectKeyMeta;
  };
}

export interface TelemetryLogItem {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface BroadcastEntry {
  id: string;
  target: string;
  message: string;
  sentAt: string;
}

export interface BackgroundJobInfo {
  job_id: string;
  status: 'running' | 'completed' | 'failed' | string;
  action?: string;
  message?: string;
  progress?: number;
  result?: unknown;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface ProjectTelemetry {
  slug?: string;
  displayName?: string;
  kind?: string;
  running: boolean;
  maintenanceMode: boolean;
  rateLimitPerMin: number;
  transportMode: string;
  requestsToday: number;
  activeUsers: number;
  errorRatePct: number;
  uptimeSeconds: number;
  manifest?: ProjectManifest;
  activeJobs?: BackgroundJobInfo[];
  messagesSent: BroadcastEntry[];
  logs: TelemetryLogItem[];
  [key: string]: unknown;
}

export interface IpWhitelistEntry {
  id: number;
  ip_or_cidr: string;
  label: string;
  is_active: boolean;
  created_at: string;
}

export interface AuditLogItem {
  id: number;
  actor_ip: string;
  action: string;
  target_project_id: number | null;
  severity: AuditSeverity;
  status: AuditStatus;
  metadata_json: string;
  created_at: string;
}
