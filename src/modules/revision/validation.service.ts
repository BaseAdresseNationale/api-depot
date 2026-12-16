import { Inject, Injectable, forwardRef, Logger } from '@nestjs/common';
import { parseISO } from 'date-fns';
import {
  validate,
  ValidateRowFullType,
  ValidateType,
  ErrorLevelEnum,
} from '@ban-team/validateur-bal';
import { version as validatorVersion } from '@ban-team/validateur-bal/package.json';

import { communeIsInPerimeters } from '@/lib/utils/perimeters.utils';
import { ChefDeFileService } from '@/modules/chef_de_file/chef_de_file.service';
import { RevisionService } from './revision.service';
import { Validation } from './revision.entity';
import { Client } from '../client/client.entity';
import { BanService } from '../ban/ban.service';

const FORMAT_BAL_SUPPORTED = ['1.4', '1.5'];

@Injectable()
export class ValidationService {
  constructor(
    private chefDeFileService: ChefDeFileService,
    @Inject(forwardRef(() => RevisionService))
    private revisionService: RevisionService,
    private banService: BanService,
    private readonly logger: Logger,
  ) {}

  private getRowCodeCommune(row: ValidateRowFullType): string {
    if (row.parsedValues.commune_insee) {
      return row.parsedValues.commune_insee as string;
    }

    if (row.additionalValues.cle_interop) {
      return row.additionalValues.cle_interop.codeCommune;
    }
  }

  private checkIsSameCommune(rows: ValidateRowFullType[], codeCommune: string) {
    return rows.every((r) => this.getRowCodeCommune(r) === codeCommune);
  }

  private async checkIsInPerimetre(
    codeCommune: string,
    client: Client,
  ): Promise<string | undefined> {
    if (client?.chefDeFileId) {
      const chefDeFile = await this.chefDeFileService.findOneOrFail(
        client.chefDeFileId,
      );
      if (chefDeFile.perimeters) {
        const now = new Date();
        const perimetersNotExpired = chefDeFile.perimeters.filter(
          ({ expiredAt }) => !expiredAt || parseISO(expiredAt) > now,
        );

        if (communeIsInPerimeters(codeCommune, perimetersNotExpired)) {
          return;
        } else if (communeIsInPerimeters(codeCommune, chefDeFile.perimeters)) {
          return 'commune_insee.perimeter_expired';
        } else {
          return 'commune_insee.out_of_perimeter';
        }
      }
    }

    return;
  }

  async getLastNbRowsFromBan(codeCommune: string): Promise<number> {
    try {
      const lookup = await this.banService.getLookup(codeCommune);
      return lookup.nbNumeros || 0;
    } catch (error) {
      this.logger.error(
        "Une erreur est survenue lors de l'apelle a lookup",
        ValidationService.name,
        error,
      );
      return 0;
    }
  }

  async getLastNbRows(codeCommune: string): Promise<number> {
    try {
      const currentRevision =
        await this.revisionService.findCurrent(codeCommune);
      return currentRevision?.validation?.rowsCount || 0;
    } catch {
      return this.getLastNbRowsFromBan(codeCommune);
    }
  }

  async checkRemoveLotNumeros(
    codeCommune: string,
    rowsCount: number,
  ): Promise<boolean> {
    try {
      const currentRevision =
        await this.revisionService.findCurrent(codeCommune);

      const nbRows = currentRevision?.validation?.rowsCount || 0;
      const newNbRows = rowsCount;
      // REMOVE > 20%
      return nbRows * 0.2 < nbRows - newNbRows;
    } catch {
      return false;
    }
  }

  public async validate(
    fileData: Buffer,
    codeCommune: string,
    client: Client,
  ): Promise<Validation> {
    const { parseOk, parseErrors, profilErrors, rows, profile } =
      (await validate(fileData)) as ValidateType;

    if (!parseOk) {
      return {
        valid: false,
        validatorVersion,
        parseErrors,
      };
    }

    const errors: string[] = profilErrors
      .filter(({ level }) => level === ErrorLevelEnum.ERROR)
      .map(({ code }) => code);
    const warnings: string[] = profilErrors
      .filter(({ level }) => level === ErrorLevelEnum.WARNING)
      .map(({ code }) => code);
    const infos: string[] = profilErrors
      .filter(({ level }) => level === ErrorLevelEnum.INFO)
      .map(({ code }) => code);

    if (!this.checkIsSameCommune(rows, codeCommune)) {
      errors.push('commune_insee.valeur_inattendue');
    }

    const errorPerimeter = await this.checkIsInPerimetre(codeCommune, client);
    if (errorPerimeter) {
      errors.push(errorPerimeter);
    }

    const rowsCount = rows.length;
    const rowsCountLast = await this.getLastNbRows(codeCommune);
    if (rowsCountLast * 0.8 < rowsCountLast - rowsCount) {
      errors.push('rows.delete_too_many_addresses');
    }

    if (rowsCountLast * 0.2 < rowsCountLast - rowsCount) {
      warnings.push('rows.delete_many_addresses');
    }

    if (!FORMAT_BAL_SUPPORTED.includes(profile)) {
      errors.push(`rows.format-${profile}-is-no-longer-supported`);
    }

    return {
      valid: errors.length === 0,
      format: profile,
      validatorVersion,
      errors,
      warnings,
      infos,
      rowsCount,
    };
  }
}
