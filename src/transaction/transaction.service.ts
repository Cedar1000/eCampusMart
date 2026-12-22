import { Injectable } from '@nestjs/common';
import { Transaction } from './entities/transaction.entity';
import { Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';

import type IQuery from 'interfaces/query.Interface';
import * as factory from 'utils/handlerFactory';

@Injectable()
export class TransactionService {
  constructor(
    @InjectRepository(Transaction)
    private readonly transactionRepo: Repository<Transaction>,
  ) {}

  // `where` and `anyOf` are passed to factory.getAll; the admin back office
  // uses them for conditions the query string can't express
  async findAll(
    query: Partial<IQuery>,
    where?: Record<string, unknown>,
    anyOf?: Record<string, unknown>[][],
  ) {
    return await factory.getAll(this.transactionRepo, query, where, anyOf);
  }

  async findOne(id: string, query: Partial<IQuery>) {
    return await factory.getOne(this.transactionRepo, id, query);
  }
}
