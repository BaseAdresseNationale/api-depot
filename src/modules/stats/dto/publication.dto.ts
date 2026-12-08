import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export interface PublishedBal {
  total: number;
  viaMesAdresses: number;
  viaMoissonneur: number;
}

export class PublicationDTO {
  @ApiProperty({ required: false, nullable: false })
  date: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      oneOf: [
        {
          type: 'object',
          properties: {
            total: { type: 'number' },
            viaMesAdresses: { type: 'number' },
            viaMoissonneur: { type: 'number' },
          },
        },
      ],
    },
    nullable: false,
  })
  publishedBAL: Record<string, PublishedBal>;
}
