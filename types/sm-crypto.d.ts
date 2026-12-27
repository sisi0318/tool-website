declare module "sm-crypto" {
  export interface Sm2KeyPairHex {
    privateKey: string
    publicKey: string
  }

  export interface Sm2DecryptOptions {
    output?: "string" | "array"
  }

  export interface Sm2SignOptions {
    pointPool?: unknown[]
    der?: boolean
    hash?: boolean
    publicKey?: string
    userId?: string
  }

  export interface Sm2VerifyOptions {
    der?: boolean
    hash?: boolean
    userId?: string
  }

  export interface Sm2Module {
    generateKeyPairHex(): Sm2KeyPairHex
    compressPublicKeyHex(publicKey: string): string
    comparePublicKeyHex(publicKey1: string, publicKey2: string): boolean
    doEncrypt(msg: string | number[], publicKey: string, cipherMode?: 0 | 1): string
    doDecrypt(
      encryptData: string,
      privateKey: string,
      cipherMode?: 0 | 1,
      options?: Sm2DecryptOptions,
    ): string | number[]
    doSignature(msg: string | number[], privateKey: string, options?: Sm2SignOptions): string
    doVerifySignature(
      msg: string | number[],
      signHex: string,
      publicKey: string,
      options?: Sm2VerifyOptions,
    ): boolean
    getPublicKeyFromPrivateKey(privateKey: string): string
    verifyPublicKey(publicKey: string): boolean
  }

  export interface Sm4Options {
    padding?: "pkcs#5" | "pkcs#7" | "none"
    mode?: "cbc"
    iv?: string | number[]
    output?: "string" | "array"
  }

  export interface Sm4Module {
    encrypt(inArray: string | number[], key: string | number[], options?: Sm4Options): string | number[]
    decrypt(inArray: string | number[], key: string | number[], options?: Sm4Options): string | number[]
  }

  export const sm2: Sm2Module
  export const sm3: (input: string | number[], options?: { key?: string | number[]; mode?: "hmac" }) => string
  export const sm4: Sm4Module
}
