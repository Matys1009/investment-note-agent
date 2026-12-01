import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { readdir, readFile, realpath, stat } from 'fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve } from 'path';
import {
  ImportLocalFileResultDto,
  ImportLocalFilesDto,
  ImportLocalFilesResponseDto,
} from '../api/dto/note.dto';
import { findProjectRoot } from '../config/loader';
import { nowLocalIsoString } from '../common/time';
import { NoteService } from './note.service';
import { FinanceReportParser, ImportedFinanceReport } from './importers/finance-report-parser';

const MAX_FILES_PER_BATCH = 50;
const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

@Injectable()
export class LocalFileImportService {
  private readonly logger = new Logger(LocalFileImportService.name);
  private readonly parser = new FinanceReportParser();

  constructor(
    @Inject(NoteService)
    private readonly noteService: NoteService,
  ) {}

  async importLocalFiles(
    dto: ImportLocalFilesDto,
  ): Promise<ImportLocalFilesResponseDto> {
    const paths = this.validateRequest(dto);
    const files: ImportLocalFileResultDto[] = [];

    this.logger.log(JSON.stringify({
      event: 'local_file_import_started',
      pathCount: paths.length,
    }));

    for (const inputPath of paths) {
      const results = await this.importPath(inputPath, MAX_FILES_PER_BATCH - files.length);
      files.push(...results);
      if (files.length > MAX_FILES_PER_BATCH) {
        throw new BadRequestException(`cannot import more than ${MAX_FILES_PER_BATCH} files per batch`);
      }
    }

    const response = {
      totalFiles: files.length,
      totalParsed: files.reduce((sum, item) => sum + item.parsed, 0),
      totalImported: files.reduce((sum, item) => sum + item.imported, 0),
      files,
      errors: files.flatMap((item) => item.errors.map((error) => `${item.path}: ${error}`)),
    };

    this.logger.log(JSON.stringify({
      event: 'local_file_import_completed',
      totalFiles: response.totalFiles,
      totalParsed: response.totalParsed,
      totalImported: response.totalImported,
      errorCount: response.errors.length,
    }));

    return response;
  }

  private validateRequest(dto: ImportLocalFilesDto): string[] {
    if (!dto || !Array.isArray(dto.paths)) {
      throw new BadRequestException('paths must be an array');
    }
    if (dto.paths.length === 0) {
      throw new BadRequestException('paths cannot be empty');
    }
    if (dto.paths.length > MAX_FILES_PER_BATCH) {
      throw new BadRequestException(`paths cannot contain more than ${MAX_FILES_PER_BATCH} entries`);
    }
    for (const path of dto.paths) {
      if (typeof path !== 'string' || !path.trim()) {
        throw new BadRequestException('each path must be a non-empty string');
      }
    }
    return dto.paths.map((path) => path.trim());
  }

  private async importPath(inputPath: string, remainingFileSlots: number): Promise<ImportLocalFileResultDto[]> {
    try {
      if (remainingFileSlots <= 0) {
        throw new BadRequestException(`cannot import more than ${MAX_FILES_PER_BATCH} files per batch`);
      }

      const resolvedPath = await this.resolveSafePath(inputPath);
      const pathStat = await stat(resolvedPath);

      if (pathStat.isDirectory()) {
        const filePaths = await this.listTxtFiles(resolvedPath);
        if (filePaths.length === 0) {
          return [{
            path: inputPath,
            parsed: 0,
            imported: 0,
            notes: [],
            errors: ['No .txt files found in directory'],
          }];
        }
        if (filePaths.length > remainingFileSlots) {
          throw new BadRequestException(`cannot import more than ${MAX_FILES_PER_BATCH} files per batch`);
        }

        const results: ImportLocalFileResultDto[] = [];
        for (const filePath of filePaths) {
          results.push(await this.importFile(filePath));
        }
        return results;
      }

      return [await this.importFile(resolvedPath)];
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'local_file_import_failed',
        path: inputPath,
        message: error instanceof Error ? error.message : String(error),
      }));
      return [{
        path: inputPath,
        parsed: 0,
        imported: 0,
        notes: [],
        errors: [error instanceof Error ? error.message : String(error)],
      }];
    }
  }

  private async importFile(inputPath: string): Promise<ImportLocalFileResultDto> {
    const result: ImportLocalFileResultDto = {
      path: inputPath,
      parsed: 0,
      imported: 0,
      notes: [],
      errors: [],
    };

    try {
      const filePath = await this.resolveSafeFilePath(inputPath);
      const content = await readFile(filePath, 'utf-8');
      const reports = this.parser.parse(content);
      result.parsed = reports.length;

      if (reports.length === 0) {
        result.errors.push('No finance reports found');
        return result;
      }

      for (const [index, report] of reports.entries()) {
        await this.importReport(report, filePath, index, result);
      }

      return result;
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error));
      this.logger.warn(JSON.stringify({
        event: 'local_file_import_failed',
        path: inputPath,
        message: error instanceof Error ? error.message : String(error),
      }));
      return result;
    }
  }

  private async importReport(
    report: ImportedFinanceReport,
    filePath: string,
    index: number,
    result: ImportLocalFileResultDto,
  ): Promise<void> {
    if (!report.title.trim()) {
      result.errors.push(`Report ${index + 1} has no title`);
      return;
    }
    if (!report.body.trim()) {
      result.errors.push(`Report ${index + 1} has no body`);
      return;
    }

    try {
      const importedAt = report.publishedAt || nowLocalIsoString();
      const existing = this.noteService.findImportedByTitle(report.title);
      const record = existing
        ? await this.noteService.update(existing.id, {
          sourceName: report.source || basename(filePath),
          title: report.title,
          tags: report.tags,
          contentMarkdown: report.body,
          publishedAt: importedAt,
          status: 'active',
        })
        : await this.noteService.create({
          noteType: 'text',
          sourceType: 'imported',
          sourceName: report.source || basename(filePath),
          title: report.title,
          tags: report.tags,
          contentMarkdown: report.body,
          publishedAt: importedAt,
          createdAt: importedAt,
          updatedAt: importedAt,
          status: 'active',
        });

      result.imported += 1;
      result.notes.push({ id: record.id, title: record.title });
    } catch (error) {
      result.errors.push(
        `Report ${index + 1} import failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async listTxtFiles(directoryPath: string): Promise<string[]> {
    const entries = await readdir(directoryPath, { withFileTypes: true });
    const filePaths: string[] = [];

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const entryPath = join(directoryPath, entry.name);
      if (entry.isDirectory()) {
        filePaths.push(...await this.listTxtFiles(entryPath));
        continue;
      }
      if (entry.isFile() && extname(entry.name).toLowerCase() === '.txt') {
        filePaths.push(entryPath);
      }
    }

    return filePaths;
  }

  private async resolveSafePath(inputPath: string): Promise<string> {
    const projectRoot = await realpath(findProjectRoot());
    const resolvedPath = isAbsolute(inputPath)
      ? resolve(inputPath)
      : resolve(projectRoot, inputPath);
    const safePath = await realpath(resolvedPath);
    const rootRelativePath = relative(projectRoot, safePath);

    if (rootRelativePath.startsWith('..') || isAbsolute(rootRelativePath)) {
      throw new Error('Path is outside the project root');
    }

    return safePath;
  }

  private async resolveSafeFilePath(inputPath: string): Promise<string> {
    const filePath = await this.resolveSafePath(inputPath);
    const fileStat = await stat(filePath);

    if (!fileStat.isFile()) {
      throw new Error('Path is not a file');
    }
    if (extname(filePath).toLowerCase() !== '.txt') {
      throw new Error('Only .txt files are supported');
    }
    if (fileStat.size > MAX_FILE_SIZE_BYTES) {
      throw new Error(`File is larger than ${MAX_FILE_SIZE_BYTES} bytes`);
    }

    return filePath;
  }
}
