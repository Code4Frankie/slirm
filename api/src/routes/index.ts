import { Router } from 'express';
import authRoutes from './auth.routes';
import billsRoutes from './bills.routes';
import gisRoutes from './gis.routes';
import billingRoutes from './billing.routes';
import dashboardRoutes from './dashboard.routes';
import paymentsRoutes from './payments.routes';
import referenceRoutes from './reference.routes';
import receiptsRoutes from './receipts.routes';
import settingsRoutes from './settings.routes';
import titlesRoutes from './titles.routes';
import usersRoutes from './users.routes';
import webhooksRoutes from './webhooks.routes';

const api = Router();
api.use('/auth', authRoutes);
api.use('/titles', titlesRoutes);
api.use('/bills', billsRoutes);
api.use('/billing', billingRoutes);
api.use('/payments', paymentsRoutes);
api.use('/webhooks', webhooksRoutes);
api.use('/dashboard', dashboardRoutes);
api.use('/receipts', receiptsRoutes);
api.use('/reference', referenceRoutes);
api.use('/settings', settingsRoutes);
api.use('/users', usersRoutes);
api.use('/gis', gisRoutes);

export default api;
