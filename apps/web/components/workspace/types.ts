import type { MusicMood, StructuredScript } from '@avs/shared-types';

export interface Message {
  id: string;
  role: 'USER' | 'ASSISTANT' | 'SYSTEM';
  content: string;
  createdAt: string;
}
export interface ScriptVersion {
  id: string;
  version: number;
  language: string;
  status: string;
  content: StructuredScript;
  researchReportId: string | null;
  createdAt: string;
  generationContext: Record<string, unknown>;
}
export interface ContentItem {
  id: string;
  projectId: string;
  prompt: string;
  topic: string | null;
  contentType: string | null;
  category: string | null;
  riskLevel: string | null;
  timeSensitive: boolean;
  audience: string | null;
  languages: string[];
  safetyChecked: boolean;
  /** Check facts against sources before the script (optional; off by default). */
  factCheck: boolean;
  /** The prompt is the owner's finished script: narrated as written. */
  ownScript: boolean;
  /** With fact check on: KEY checks only the key figures (specs, prices, dates); ALL checks every fact. */
  factScope: 'ALL' | 'KEY';
  /** Auto mode only: the step running now and how long nothing has changed. */
  autoActivity?: {
    job: { type: string; status: 'QUEUED' | 'RUNNING'; progress: number; message: string | null; sinceSec: number } | null;
    idleSec: number;
  };
  /** Background music chosen on New video; null = automatic. */
  music: { off?: true; mood?: MusicMood; assetId?: string } | null;
  status: string;
  /** MANUAL: the owner runs each step. AUTO: steps run by themselves up to review. */
  mode: 'MANUAL' | 'AUTO';
  /** Auto mode: offer to post to all linked accounts after approval. */
  autoPost: boolean;
  /** Auto mode: the step it last started, or "stopped". */
  autoStage: string | null;
  /** Auto mode: why it stopped. */
  autoError: string | null;
  /** Requested length (seconds); null uses the project's setting. */
  targetDurationSec: number | null;
  /** The owner's photos/clips for this video, in scene order. */
  mediaAssetIds: string[];
  project: { id: string; name: string; settings: Record<string, unknown> };
  conversations: { id: string; messages: Message[] }[];
  researchReports: { id: string; status: string; snapshotId: string | null; _count: { claims: number } }[];
  scripts: { id: string; versions: ScriptVersion[] }[];
  motorcycle: { make: string; model: string; year: number | null; specifications: { key: string; value: string; unit: string | null }[] } | null;
}
export interface Source {
  id: string;
  url: string;
  title: string;
  publisher: string | null;
  author: string | null;
  publishedAt: string | null;
  retrievedAt: string;
  type: string;
  accessible: boolean;
}
export interface Evidence {
  id: string;
  relation: 'SUPPORTS' | 'CONTRADICTS' | 'CONTEXT';
  summary: string;
  locator: string | null;
  excluded: boolean;
  excludeReason: string | null;
  source: Source;
}
export interface Review {
  id: string;
  reviewerType: 'HUMAN' | 'SYSTEM';
  decision: string;
  resultingStatus: string;
  rationale: string;
  policyVersion: string;
  createdAt: string;
}
export interface Claim {
  id: string;
  text: string;
  type: string;
  status: string;
  mandatory: boolean;
  removed: boolean;
  riskLevel: string;
  timeSensitive: boolean;
  evidence: Evidence[];
  reviews: Review[];
}
export interface Report {
  id: string;
  status: string;
  researchPlan: string[];
  snapshotId: string | null;
  policyVersion: string | null;
  completedAt: string | null;
  /** Why the last research attempt failed; null otherwise. */
  error: string | null;
  claims: Claim[];
}
export interface Gate {
  allowed: boolean;
  /** `kind` is missing from older servers. */
  blockers: { kind?: 'safety' | 'lock' | 'claim'; claimId?: string; reason: string }[];
  policyVersion: string;
  reportId: string | null;
  snapshotId: string | null;
}
export interface Scene {
  id: string;
  order: number;
  durationSec: number;
  narration: string;
  onScreenText: string | null;
  visualPrompt: string | null;
  motionPrompt: string | null;
  transition: string | null;
  mode: string;
  claimIds: string[];
  assetId: string | null;
}
export interface Approval {
  id: string;
  revision: number;
  checksum: string;
  decision: 'APPROVED' | 'REJECTED';
  notes: string | null;
  createdAt: string;
}
export interface Video {
  id: string;
  scriptVersionId: string;
  revision: number;
  renderStatus: string;
  checksum: string | null;
  durationSec: number | null;
  validation: { check: string; message: string }[];
  error: string | null;
  /** Render choices stored with the revision (template, captions, titleCard, size…). */
  outputSettings?: { captions?: boolean; template?: string; targetDurationSec?: number; extraFormats?: string[] } | null;
  /** Extra frames rendered from this revision (square, landscape), approved together with the main file. */
  formats?: { id: string; preset: string; width: number; height: number; checksum: string; durationSec: number }[];
  /** Set when retention removed this unapproved revision's media. */
  mediaPurgedAt?: string | null;
  createdAt: string;
  scenes: Scene[];
  approvals: Approval[];
  /** In the revision list: how many posts were made from it. */
  _count?: { publishJobs: number };
}
