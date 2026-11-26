import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { CatalogService } from './catalog.service';

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('suites')
  listSuites() {
    return this.catalog.listSuites();
  }

  @Get('suites/:id')
  getSuite(@Param('id') id: string) {
    return this.catalog.getSuite(id);
  }

  @Get('configs')
  listConfigs() {
    return this.catalog.listConfigs();
  }

  @Get('configs/:id')
  getConfig(@Param('id') id: string) {
    return this.catalog.getConfig(id);
  }

  @Post('configs')
  createConfig(@Body() body: unknown) {
    return this.catalog.createConfig(body);
  }

  @Put('configs/:id')
  updateConfig(@Param('id') id: string, @Body() body: unknown) {
    return this.catalog.updateConfig(id, body);
  }

  @Delete('configs/:id')
  @HttpCode(204)
  async deleteConfig(@Param('id') id: string) {
    await this.catalog.deleteConfig(id);
  }

  @Get('skills')
  listSkills() {
    return this.catalog.listSkills();
  }

  @Post('catalog/reload')
  reload() {
    return this.catalog.reload();
  }
}
