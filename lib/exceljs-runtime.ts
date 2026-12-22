// ExcelJS' Node entry eagerly loads its streaming writer. The pinned archiver
// dependency is ESM, so that entry fails at module load on the deployed Node.
// The bundled workbook entry supports the read/write APIs used by importation
// without loading the streaming writer.
// The distribution bundle has no declarations; keep the public ExcelJS types.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ExcelJS = require('exceljs/dist/exceljs.js') as typeof import('exceljs');
export default ExcelJS;
