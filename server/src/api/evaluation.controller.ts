import { Body, Controller, Post } from '@nestjs/common';
import { EvaluationCaseDto, EvaluationJudgeService, EvaluationMetric } from '../services/evaluation-judge.service';

interface JudgeRequestDto {
  metric: EvaluationMetric;
  case: EvaluationCaseDto;
}

@Controller('evaluation')
export class EvaluationController {
  constructor(private readonly judgeService: EvaluationJudgeService) {}

  @Post('judge')
  judge(@Body() body: JudgeRequestDto) {
    return this.judgeService.judge(body.case, body.metric);
  }
}
