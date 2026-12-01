import 'express';

declare global {
  namespace Express {
    interface Request {
      user?: import('../middleware/auth').AuthUser;
      stateId?: string; // resolved tenant
      rawBody?: Buffer; // needed for webhook signature checks
    }
  }
}
export {};
