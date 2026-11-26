import 'dotenv/config';
import 'reflect-metadata';
import { type INestApplication, type Type, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type {Request,Response,NextFunction} from 'express';
import {allowedOrigins} from './cors';
export async function createService(module:Type<unknown>, portKey:string, fallback:number):Promise<INestApplication> {
  const app=await NestFactory.create(module,{rawBody:true});
  app.setGlobalPrefix('api');
  app.use((_req:Request,res:Response,next:NextFunction)=>{res.setHeader('Cache-Control','no-store');next();});
  app.useGlobalPipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}));
  app.enableShutdownHooks();
  app.enableCors({origin:allowedOrigins()});
  await app.listen(Number(process.env[portKey]??fallback),'0.0.0.0'); return app;
}
