import { IsNotEmpty, IsString, Length, Matches, MaxLength } from "class-validator";

export class RequestOtpDto {
  @IsString() @IsNotEmpty() @MaxLength(254)
  identifier!: string;
}

export class VerifyOtpDto {
  @IsString() @IsNotEmpty() @MaxLength(254)
  identifier!: string;

  @IsString() @Matches(/^\d{4,8}$/, { message: "code must be 4 to 8 digits" })
  code!: string;
}

export class SelectOrgDto {
  @IsString() @Length(16, 128)
  ticket!: string;

  @IsString() @IsNotEmpty() @MaxLength(64)
  orgId!: string;
}

export class RefreshDto {
  @IsString() @Length(16, 256)
  refreshToken!: string;
}
