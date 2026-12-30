/** Only host-verified facts belong here, never a manifest-supplied trust level. */
export interface AdmissionFacts {
  staticOnly: boolean;
  compatible: boolean;
  quarantined: boolean;
  authorized: boolean;
  digest: string;
  source: string;
  verifiedSigner?: string;
  workspaceKey: string;
  workspaceEpoch: number;
  grantRevision: number;
}

export interface CohortApproval {
  source: string;
  digest: string;
  signer: string;
  cohort: string;
  backendApproved: boolean;
}

export type Admission =
  | { level: 'L0'; executable: false; reason: 'STATIC_ONLY' }
  | { level: 'L1'; executable: true; domain: string }
  | { level: 'L2'; executable: false; reason: 'ISOLATION_UNAVAILABLE' }
  | {
      level: 'L3';
      executable: false;
      reason: 'PERMISSION_DENIED' | 'RUNTIME_INCOMPATIBLE' | 'QUARANTINED';
    };

/** Recompute on install, reload, workspace or grant changes. Invalidate the old
 * binding first, even when the resulting co-residency domain is unchanged. */
export function decideIsolation(
  facts: AdmissionFacts,
  approvals: readonly CohortApproval[] = []
): Admission {
  if (facts.staticOnly) return { level: 'L0', executable: false, reason: 'STATIC_ONLY' };
  if (facts.quarantined) return { level: 'L3', executable: false, reason: 'QUARANTINED' };
  if (!facts.compatible) return { level: 'L3', executable: false, reason: 'RUNTIME_INCOMPATIBLE' };
  if (
    !facts.authorized ||
    !facts.workspaceKey ||
    !Number.isSafeInteger(facts.workspaceEpoch) ||
    facts.workspaceEpoch < 0 ||
    !Number.isSafeInteger(facts.grantRevision) ||
    facts.grantRevision < 0
  ) {
    return { level: 'L3', executable: false, reason: 'PERMISSION_DENIED' };
  }
  const approved = approvals.find(
    (rule) =>
      rule.backendApproved &&
      rule.cohort.trim() &&
      facts.digest &&
      facts.digest === rule.digest &&
      facts.source &&
      facts.source === rule.source &&
      facts.verifiedSigner &&
      facts.verifiedSigner === rule.signer
  );
  if (approved) {
    const domain =
      'L1:' + JSON.stringify([approved.cohort, facts.workspaceKey, facts.workspaceEpoch]);
    return { level: 'L1', executable: true, domain };
  }
  // The user-selected execution paths are checked in admission.ts before legacy cohort decisions.
  return { level: 'L2', executable: false, reason: 'ISOLATION_UNAVAILABLE' };
}

export function isExecutableDomain(domain: string): boolean {
  return (
    typeof domain === 'string' &&
    ((domain.startsWith('L1:') && !!domain.slice(3).trim()) ||
      /^L2:quickjs:[a-f0-9]{64}$/.test(domain) ||
      /^DEV:\["[^"]+","[a-f0-9]{64}",".+",\d+\]$/.test(domain))
  );
}
