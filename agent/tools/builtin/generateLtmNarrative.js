import { strictCacheEnabled, demandEnabled, cacheLease, loadBoundCache, cacheModelHash } from './c1ParityCache.js';
import { recoverBoundFeedback } from './c1ParityDemand.js';
import { z } from 'zod';
import { validateAnalysisRunAliases } from './fullSavedRunAliases.js';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { createFeedbackRequestMessage } from '../../utilities/MessageProtocol.js';
import { callLTMEngine } from '../../utilities/EngineWrapper.js';
import { generateRequestId, createSuccessResponse, createErrorResponse, loadBehaviorContent, selectEngineModel } from './toolHelpers.js';

/**
 * Generate a narrative explanation of feedback loops and their influence on model behavior
 */
export function createGenerateLtmNarrativeTool(sessionManager, sessionId, sendToClient, agentProfile) {
  return {
    description: 'Generate a narrative explanation of feedback loops and their influence on model behavior (Loops That Matter analysis).',
    supportedModes: ['sfd'],
    inputSchema: z.object({
      difficulty: z.enum(["normal", "hard"]).describe("The expected difficulty of this task"),
      parameters: z.object({
        problemStatement: z.string().optional().describe('Description of dynamic issue to address'),
        backgroundKnowledge: z.string().optional().describe('Background information for LLM'),
        runIds: z.array(z.string()).optional().describe('Run IDs to include as behavior data; defaults to the last run')
      }).optional()
    }),
    handler: async ({ difficulty, parameters }) => {
      let release;
      try {
        const session = sessionManager.getSession(sessionId);
        if (!session) {
          throw new Error(`Session not found: ${sessionId}`);
        }

        validateAnalysisRunAliases(session, parameters?.runIds);
        const model = sessionManager.getClientModel(sessionId);
        if (!model) {
          return createErrorResponse('No model available in session');
        }

        const underlyingModel = selectEngineModel(agentProfile, difficulty, 'nonBuild');
        const baseParameters = { ...parameters, clientId: session.clientId, source: session.agentName, underlyingModel };
        const sessionTempDir = sessionManager.getSessionTempDir(sessionId);
        const feedbackPath = join(sessionTempDir, 'feedback.json');
        const strict = strictCacheEnabled();
        let bound, boundModel;
        if (strict) {
          release = cacheLease(session);
          boundModel = cacheModelHash(sessionManager, sessionId);
          bound = loadBoundCache(sessionManager, sessionId, session, parameters?.runIds, { allowMissingFeedback: demandEnabled() });
        }
        let feedbackContent = strict ? bound.feedbackContent : (existsSync(feedbackPath)
          ? JSON.parse(readFileSync(feedbackPath, 'utf-8')).feedbackContent
          : undefined);

        const behaviorContent = strict ? bound.behaviorContent : loadBehaviorContent(sessionTempDir, parameters?.runIds);
        const enrichedParameters = behaviorContent ? { ...baseParameters, behaviorContent } : baseParameters;

        if (strict && demandEnabled() && !feedbackContent) {
          const recovered = await recoverBoundFeedback(sessionManager, sessionId, session, parameters?.runIds, boundModel, sendToClient);
          feedbackContent = recovered.feedbackContent;
        }

        if (!feedbackContent) {

          const requestId = generateRequestId('feedback');

          await sendToClient(createFeedbackRequestMessage(sessionId, requestId, []));

          const resultPromise = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
              reject(new Error('Feedback request timeout: Client did not respond within 30 seconds'));
            }, 30000);

            if (!session.pendingFeedbackRequests) {
              session.pendingFeedbackRequests = new Map();
            }
            session.pendingFeedbackRequests.set(requestId, { resolve, reject, timeout });
          });

          const feedbackData = await resultPromise;

          // Write feedback to disk instead of passing directly into context
          sessionManager.writeDataToDisk(sessionId, 'feedback.json', {
            feedbackContent: feedbackData.feedbackContent,
            runIds: feedbackData.runIds
          });

          feedbackContent = feedbackData.feedbackContent;
        }

        const result = await callLTMEngine(model, feedbackContent, enrichedParameters);
        if (strict && cacheModelHash(sessionManager, sessionId) !== boundModel) throw Error('C1_CACHE_MODEL_CHANGED');

        if (!result.success) {
          return createErrorResponse(result.error);
        }

        return createSuccessResponse({
          feedbackLoops: result.feedbackLoops,
          output: result.output
        });
      } catch (error) {
        return createErrorResponse(error.message);
      } finally { release?.(); }
    }
  };
}
