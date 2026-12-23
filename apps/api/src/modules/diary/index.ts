/** The diary context's public face: other contexts write entries through `addEntry` only. */
export {
  addEntry,
  createDiaryService,
  readEntry,
  taggedEntries,
  type DiaryService,
  type NewDiaryEntry,
} from './service.js';
export { diaryRoutes } from './routes.js';
