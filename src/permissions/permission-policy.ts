import path from 'node:path'

import { getActiveWorkspaceRoot } from '../lib/workspace-scope'
import { isSessionPlanFile } from '../plans/plan-store'
import type { AnyToolDefinition, ToolPermissionRequest } from '../tools/tool-types'

export interface PermissionPolicyRequest {
  toolId: string
  subject: string
  metadata?: Record<string, unknown>
}

export class PermissionPolicy {
  buildToolRequest(
    definition: AnyToolDefinition,
    input: unknown,
    request: ToolPermissionRequest,
  ): PermissionPolicyRequest {
    const metadata = { ...request.metadata }
    const planFilePath = definition.permissionMetadata?.planFilePath?.(input)

    if (typeof planFilePath === 'string' && planFilePath.trim()) {
      // Plan files live in the user-level Gambit data directory, which is
      // usually outside the workspace, so resolve without the workspace
      // containment check before classifying the path.
      const resolved = path.resolve(getActiveWorkspaceRoot(), planFilePath)
      if (isSessionPlanFile(resolved)) {
        metadata.isPlanFileWrite = true
      }
    }

    return {
      toolId: definition.id,
      subject: request.subject,
      metadata,
    }
  }
}
