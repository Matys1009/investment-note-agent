import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Query } from '@nestjs/common';
import type { EvaluationCaseInput } from '../store/evaluation.store';
import { EvaluationOpsService } from '../services/evaluation-ops.service';
import type { EvaluationRunInput } from '../services/evaluation-ops.service';

@Controller('evaluation-ops')
export class EvaluationOpsController {
  constructor(@Inject(EvaluationOpsService) private readonly evaluationOps: EvaluationOpsService) {}

  @Get('cases')
  listCases() {
    return { items: this.evaluationOps.listCases() };
  }

  @Post('cases')
  createCase(@Body() body: EvaluationCaseInput) {
    return this.evaluationOps.createCase(body);
  }

  @Put('cases/:id')
  updateCase(@Param('id') id: string, @Body() body: EvaluationCaseInput) {
    return this.evaluationOps.updateCase(id, body);
  }

  @Delete('cases/:id')
  deleteCase(@Param('id') id: string) {
    return this.evaluationOps.deleteCase(id);
  }

  @Post('cases/:id/execute')
  executeCase(@Param('id') id: string, @Body() body: Omit<EvaluationRunInput, 'name' | 'caseIds'>) {
    return this.evaluationOps.executeCaseOnce(id, body ?? {});
  }

  @Get('cases/:id/executions')
  listCaseExecutions(@Param('id') id: string) {
    return { items: this.evaluationOps.listCaseExecutions(id) };
  }

  @Get('runs')
  listRuns() {
    return { items: this.evaluationOps.listRuns() };
  }

  @Get('runs/:id')
  getRun(@Param('id') id: string) {
    return this.evaluationOps.getRun(id);
  }

  @Post('runs')
  createRun(@Body() body: EvaluationRunInput) {
    return this.evaluationOps.createRun(body ?? {});
  }

  @Post('runs/:id/cancel')
  cancelRun(@Param('id') id: string) {
    return this.evaluationOps.cancelRun(id);
  }

  @Delete('runs/:id')
  deleteRun(@Param('id') id: string) {
    return this.evaluationOps.deleteRun(id);
  }

  @Get('compare')
  compareRuns(@Query('baseRunId') baseRunId: string, @Query('candidateRunId') candidateRunId: string) {
    return this.evaluationOps.compareRuns(baseRunId, candidateRunId);
  }
}
