import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError } from 'axios';
import { DIDIT_TIMEOUT_MS, DIDIT_URL } from './kyc.constants';

// What a check came to:
// - result: NIMC answered (status from Didit's status and match_type)
// - unavailable: NIMC or Didit couldn't answer; not counted, the app says try later
// - rejected-input: NIMC refused the details as malformed (not billed)
export type DiditOutcome =
  | {
      kind: 'result';
      status: 'verified' | 'in_review' | 'declined';
      requestId: string | null;
    }
  | { kind: 'unavailable' }
  | { kind: 'rejected-input' };

export interface DiditCheckInput {
  nin: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  userId: string;
}

// Didit nests the result: { request_id, database_validation: { status,
// match_type, validations, errors }, vendor_data }
interface DiditValidation {
  status?: string;
  match_type?: string | null;
  validations?: { outcome_code?: string }[];
  errors?: { code?: string; error?: string; outcome_code?: string }[];
}

export interface DiditResponse {
  request_id?: string;
  database_validation?: DiditValidation | null;
}

// A field Didit documents as a list, or nothing if it isn't one
const list = <T>(value: T[] | null | undefined): T[] =>
  Array.isArray(value) ? value : [];

const REGISTRY_DOWN = new Set(['REGISTRY_UNAVAILABLE', 'REGISTRY_ERROR']);

// Maps Didit's 200 answer to our status. Didit approves a partial match
// unless told to decline it, and its only other choice is to do nothing, so a
// partial match comes back Approved: only Approved with full_match verifies
export const mapDiditResponse = (body: DiditResponse): DiditOutcome => {
  const result = body.database_validation ?? {};

  const codes = [
    ...list(result.validations).map((v) => v?.outcome_code),
    ...list(result.errors).flatMap((e) => [e?.code, e?.error, e?.outcome_code]),
  ].filter((c): c is string => typeof c === 'string');

  if (codes.some((c) => REGISTRY_DOWN.has(c))) return { kind: 'unavailable' };

  const requestId = body.request_id ?? null;
  const status = (result.status ?? '').toLowerCase();

  if (status === 'approved') {
    return {
      kind: 'result',
      status: result.match_type === 'full_match' ? 'verified' : 'in_review',
      requestId,
    };
  }

  if (status === 'declined')
    return { kind: 'result', status: 'declined', requestId };

  // In Review, or anything new: a person looks at it
  return { kind: 'result', status: 'in_review', requestId };
};

@Injectable()
export class DiditClient {
  private readonly logger = new Logger(DiditClient.name);

  constructor(private readonly config: ConfigService) {}

  async checkNin(input: DiditCheckInput): Promise<DiditOutcome> {
    const apiKey = this.config.get<string>('DIDIT_API_KEY');

    if (!apiKey) {
      this.logger.error('DIDIT_API_KEY is not set');
      return { kind: 'unavailable' };
    }

    let data: DiditResponse;
    try {
      ({ data } = await axios.post<DiditResponse>(
        DIDIT_URL,
        {
          issuing_state: 'NGA',
          services: ['nga_national_id'],
          national_id: input.nin,
          first_name: input.firstName,
          last_name: input.lastName,
          date_of_birth: input.dateOfBirth,
          consent: true,
          no_match_action: 'DECLINE',
          vendor_data: input.userId,
        },
        {
          headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
          timeout: DIDIT_TIMEOUT_MS,
        },
      ));
    } catch (error) {
      return this.mapError(error);
    }

    // Didit answered 200: a failure from here on is ours reading the reply,
    // not Didit or NIMC being down, so it's logged as such
    try {
      const outcome = mapDiditResponse(data);

      if (outcome.kind === 'unavailable') {
        this.logger.warn(
          `Didit answered 200 but the registry was unavailable (${this.describe(data)})`,
        );
      }

      return outcome;
    } catch (error) {
      this.logger.error(
        `Couldn't read Didit's 200 reply (${this.describe(data)})`,
        error,
      );
      return { kind: 'unavailable' };
    }
  }

  // The reply's shape and status, without any personal data
  private describe(data: unknown) {
    const body = (data ?? {}) as DiditResponse;
    const result = body.database_validation;

    return [
      `type ${typeof data}`,
      `keys ${Object.keys(body).join(',') || 'none'}`,
      `status ${result?.status ?? 'none'}`,
      `match_type ${result?.match_type ?? 'none'}`,
      `error codes ${
        list(result?.errors)
          .map((e) => e?.code ?? e?.error ?? e?.outcome_code)
          .join(',') || 'none'
      }`,
    ].join('; ');
  }

  private mapError(error: unknown): DiditOutcome {
    const err = error as AxiosError<{
      code?: string;
      error?: string;
      detail?: string;
    }>;
    const status = err.response?.status;
    const code = err.response?.data?.code ?? err.response?.data?.error;

    if (status === 400 && code === 'provider_rejected_input') {
      return { kind: 'rejected-input' };
    }

    if (status === 403) {
      // Live key with no paid plan or top-up, or not enough balance
      this.logger.error(
        'Didit refused the check (403): check the plan and balance',
      );
    } else if (status) {
      this.logger.warn(`Didit answered ${status}${code ? ` ${code}` : ''}`);
    } else {
      this.logger.warn(`Didit unreachable: ${err.code ?? err.message}`);
    }

    return { kind: 'unavailable' };
  }
}
