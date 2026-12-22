export class ProviderError extends Error {
  constructor(message, status = 502, code = 'PROVIDER') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class AssetError extends Error {
  constructor(message, status = 400, code = 'ASSET') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
