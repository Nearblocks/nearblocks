import client from 'prom-client';

import { logger } from 'nb-logger';
import { createMetrics } from 'nb-prom';

import config from '#config';

const metrics = createMetrics({ indexer: 'ft-state', network: config.network });

export const { register } = metrics;
export const server = metrics.startMetricsServer(3010);
server.on('listening', () =>
  logger.info('metrics server listening on port 3010'),
);

export const audit = {
  auditsTotal: new client.Counter({
    help: 'Total number of contracts audited, by verdict',
    labelNames: ['status'],
    name: 'ft_state_audit_total',
    registers: [register],
  }),
  oldestCheckedAtSeconds: new client.Gauge({
    help: 'Age in seconds of the least recently audited row still in rotation',
    name: 'ft_state_audit_oldest_checked_at_seconds',
    registers: [register],
  }),
  pendingBacklog: new client.Gauge({
    help: 'Number of contracts in the roster never yet audited',
    name: 'ft_state_audit_pending_backlog',
    registers: [register],
  }),
  statusContracts: new client.Gauge({
    help: 'Number of contracts per audit status',
    labelNames: ['status'],
    name: 'ft_state_audit_status_contracts',
    registers: [register],
  }),
  untrackedContracts: new client.Gauge({
    help: 'Number of untracked contracts per reason',
    labelNames: ['reason'],
    name: 'ft_state_untracked_contracts',
    registers: [register],
  }),
};

export const capture = {
  candidateRowsTotal: new client.Counter({
    help: 'Total number of balance rows recorded',
    name: 'ft_state_candidate_rows_total',
    registers: [register],
  }),
  classifiedContracts: new client.Gauge({
    help: 'Number of contracts currently classified as FT from deployed code',
    name: 'ft_state_classified_contracts',
    registers: [register],
  }),
};

export default metrics;
