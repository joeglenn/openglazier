/** The design context's public face: app.ts wires these; other contexts use the service only. */
export { createDesignService, type DesignService } from './application/save-design.js';
export { createDesignRepo } from './infrastructure/design.repo.js';
export { activeDesignRules, loadHardwareProfile } from './infrastructure/hardware-profile.js';
export { designRoutes } from './interface/routes.js';
