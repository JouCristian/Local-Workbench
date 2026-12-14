import {joinSpans} from '../../supabase/functions/workbench-reminders/spans';
import { z } from 'zod';
import { workspaceDataSchema } from '../../src/domain/model';

export const syncedWorkspaceSchema = z.object({
  revision: z.number().int().positive(),
  synced_at: z.iso.datetime({ offset: true }),
  write_id: z.uuid().optional(),
  workspace: workspaceDataSchema.transform(data=>({...data,schedules:joinSpans(data.schedules)})),
});
