use anchor_lang::prelude::*;

#[error_code]
pub enum ShieldError {
    #[msg("Signer is not the configured keeper")]
    NotKeeper,
    #[msg("Signer is not the configured admin")]
    NotAdmin,
    #[msg("Program is paused")]
    Paused,
    #[msg("Expiry must be at least 300 seconds away")]
    ExpiryTooSoon,
    #[msg("Invalid direction")]
    InvalidDirection,
    #[msg("Strike must be non-zero")]
    InvalidStrike,
    #[msg("Strike is on the wrong side of the current price")]
    StrikeWrongSide,
    #[msg("Price update exponent is not -8")]
    BadExponent,
    #[msg("Price update is for a different feed")]
    WrongFeed,
    #[msg("Price update is not fully verified")]
    NotFullyVerified,
    #[msg("Market is not open")]
    MarketNotOpen,
    #[msg("Touch submitted after the grace period")]
    GraceExpired,
    #[msg("Price publish time is outside the market window")]
    OutsideWindow,
    #[msg("Price is not at or beyond the strike")]
    StrikeNotReached,
    #[msg("Market has not expired")]
    NotExpired,
    #[msg("Untouched market is still inside the grace period")]
    InGracePeriod,
    #[msg("Market already resolved")]
    AlreadyResolved,
    #[msg("Cover must be greater than zero")]
    ZeroCover,
    #[msg("YES token balance is below the cover")]
    InsufficientYes,
    #[msg("Token account is not the owner's YES account for this market")]
    WrongYesAccount,
    #[msg("Market did not resolve YES")]
    NotResolvedYes,
    #[msg("Shield already claimed")]
    AlreadyClaimed,
    #[msg("pm-AMM market account does not match the barrier market")]
    WrongPmMarket,
    #[msg("Collateral mint does not match config")]
    WrongCollateralMint,
    #[msg("Invalid venue")]
    InvalidVenue,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Market has not been touched")]
    NotTouched,
    #[msg("Deposits for this vault have closed")]
    DepositsClosed,
    #[msg("Deposits for this vault are still open")]
    DepositsOpen,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Vault times must be in the future and in order")]
    BadVaultTimes,
    #[msg("Vault is already settled")]
    VaultSettled,
    #[msg("Vault is not settled and its capital is in pools")]
    VaultInPlay,
    #[msg("Vault still has liquidity in unresolved pools, or its settle time has not come")]
    VaultNotReady,
    #[msg("Market expires after the vault settles")]
    MarketOutlivesVault,
    #[msg("Token account does not belong to this vault or mint")]
    WrongVaultAccount,
    #[msg("Not enough idle collateral in the vault")]
    InsufficientIdle,
    #[msg("Market is not resolved")]
    NotResolved,
    #[msg("No shares to withdraw")]
    NoShares,
    #[msg("YES shares are not delegated to the program for the full cover")]
    NotDelegated,
    #[msg("Token account is not the right one for this claim")]
    WrongClaimAccount,
}
