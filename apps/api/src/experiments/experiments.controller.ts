import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ExperimentsService } from './experiments.service';
import { RunsService } from './runs.service';

@Controller()
export class ExperimentsController {
  constructor(
    private readonly experiments: ExperimentsService,
    private readonly runs: RunsService,
  ) {}

  @Get('experiments')
  list() {
    return this.experiments.list();
  }

  @Post('experiments/estimate')
  @HttpCode(200)
  estimate(@Body() body: unknown) {
    return this.experiments.estimate(body);
  }

  @Post('experiments')
  create(@Body() body: unknown) {
    return this.experiments.create(body);
  }

  @Post('experiments/import')
  import(@Body() body: Parameters<ExperimentsService['importBundle']>[0]) {
    return this.experiments.importBundle(body);
  }

  @Get('experiments/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.experiments.get(id);
  }

  @Get('experiments/:id/export')
  @Header('Content-Type', 'application/json')
  async export(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const bundle = await this.experiments.exportBundle(id);
    res.setHeader('Content-Disposition', `attachment; filename="experiment-${id}.json"`);
    res.send(JSON.stringify(bundle));
  }

  @Post('experiments/:id/cancel')
  @HttpCode(204)
  async cancel(@Param('id', ParseUUIDPipe) id: string) {
    await this.experiments.cancel(id);
  }

  @Post('experiments/:id/retry-errors')
  @HttpCode(200)
  retryErrors(@Param('id', ParseUUIDPipe) id: string) {
    return this.experiments.retryErrors(id);
  }

  @Delete('experiments/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.experiments.remove(id);
  }

  @Get('experiments/:id/runs')
  listRuns(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('taskId') taskId?: string,
    @Query('armId') armId?: string,
    @Query('status') status?: string,
  ) {
    return this.runs.list(id, { taskId, armId, status });
  }

  @Get('runs/:id')
  getRun(@Param('id', ParseUUIDPipe) id: string) {
    return this.runs.get(id);
  }
}
