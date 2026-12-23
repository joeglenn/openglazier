/** The sales context's public face: app.ts wires the services; crm converts leads with `createJob`. */
export { createJob, createJobService, type JobService } from './application/jobs.js';
export { salesRoutes } from './interface/routes.js';
