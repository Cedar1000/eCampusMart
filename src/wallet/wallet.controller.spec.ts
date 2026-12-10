import { Test, TestingModule } from '@nestjs/testing';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';
import { KycService } from 'src/kyc/kyc.service';

describe('WalletController', () => {
  let controller: WalletController;
  let walletService: {
    initializeTransaction: jest.Mock;
  };

  beforeEach(async () => {
    walletService = {
      initializeTransaction: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WalletController],
      providers: [
        {
          provide: WalletService,
          useValue: walletService,
        },
        { provide: KycService, useValue: { isVerified: jest.fn() } },
      ],
    }).compile();

    controller = module.get<WalletController>(WalletController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
