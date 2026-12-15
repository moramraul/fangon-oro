import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsMongoId,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { EventStatus } from '../schemas/event.schema';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

class OptionalParticipants {
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayUnique((value: unknown) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsMongoId({ each: true })
  participantIds?: string[];
}

export class UpdateEventDto extends OptionalParticipants {
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(90000)
  @Matches(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)
  image?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  startDate?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  endDate?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsEnum(EventStatus)
  status?: EventStatus;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  description?: string;
}

export class CreateEventDto extends OptionalParticipants {
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsBoolean()
  isTest?: boolean;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsString()
  @MaxLength(90000)
  @Matches(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)
  image!: string;

  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  startDate!: string;

  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  endDate!: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsEnum(EventStatus)
  status?: EventStatus;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  description?: string;
}

export class SetParticipantsDto {
  @IsArray()
  @ArrayUnique((value: unknown) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsMongoId({ each: true })
  participantIds!: string[];
}

export class SetEventStatusDto {
  @IsEnum(EventStatus)
  status!: EventStatus;
}
