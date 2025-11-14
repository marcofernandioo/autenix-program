use anchor_lang::prelude::*;
use anchor_lang::solana_program::{program::invoke_signed, instruction::{Instruction, AccountMeta}};
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_2022::{self, Token2022};
use anchor_spl::token_interface::{Mint as MintInterface, TokenAccount, MintTo};

declare_id!("9nRBFmz9bwsdQbBBcrdEdYipiGq2PZukRx41GEYauUVK"); // Replace with: anchor keys list

#[program]
pub mod notary {
    use super::*;

    pub fn notarize(
        ctx: Context<Notarize>,
        docname: String,
        version: u32,
        checksum: [u8; 32],
    ) -> Result<()> {
        require!(!docname.is_empty(), NotaryError::EmptyDocName);
        require!(checksum.len() == 32, NotaryError::InvalidChecksum);

        let timestamp = Clock::get()?.unix_timestamp;
        
        // Convert checksum to hex
        let checksum_hex = checksum
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect::<String>();

        // Build metadata JSON URI
        let json_uri = format!(
            "data:application/json,{{\"docname\":\"{}\",\"version\":{},\"checksum\":\"{}\",\"author\":\"{}\",\"timestamp\":{}}}",
            docname,
            version,
            checksum_hex,
            ctx.accounts.author.key(),
            timestamp
        );

        // Initialize metadata using manual instruction building
        // spl-token-2022 metadata instruction discriminator: [0] = Initialize
        let mut data = vec![0u8]; // Initialize instruction discriminator
        
        // Encode name length + name
        let name_bytes = docname.as_bytes();
        data.extend_from_slice(&(name_bytes.len() as u32).to_le_bytes());
        data.extend_from_slice(name_bytes);
        
        // Encode symbol length + symbol
        let symbol = "PROOF";
        let symbol_bytes = symbol.as_bytes();
        data.extend_from_slice(&(symbol_bytes.len() as u32).to_le_bytes());
        data.extend_from_slice(symbol_bytes);
        
        // Encode URI length + URI
        let uri_bytes = json_uri.as_bytes();
        data.extend_from_slice(&(uri_bytes.len() as u32).to_le_bytes());
        data.extend_from_slice(uri_bytes);

        let metadata_ix = Instruction {
            program_id: ctx.accounts.token_program.key(),
            accounts: vec![
                AccountMeta::new(ctx.accounts.mint.key(), false),
                AccountMeta::new_readonly(ctx.accounts.author.key(), true),
                AccountMeta::new_readonly(ctx.accounts.mint.key(), false),
            ],
            data,
        };

        invoke_signed(
            &metadata_ix,
            &[
                ctx.accounts.mint.to_account_info(),
                ctx.accounts.author.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
            &[],
        )
        .map_err(|_| NotaryError::MetadataInitFailed)?;

        // Mint 1 token to author's ATA
        let cpi_accounts = MintTo {
            mint: ctx.accounts.mint.to_account_info(),
            to: ctx.accounts.token_account.to_account_info(),
            authority: ctx.accounts.author.to_account_info(),
        };
        let cpi_ctx = CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            cpi_accounts,
        );
        token_2022::mint_to(cpi_ctx, 1)?;

        // Emit event for indexing
        emit!(NotarizedEvent {
            author: ctx.accounts.author.key(),
            mint: ctx.accounts.mint.key(),
            docname,
            version,
            checksum,
            timestamp,
        });

        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(docname: String, version: u32, checksum: [u8; 32])]
pub struct Notarize<'info> {
    #[account(mut)]
    pub author: Signer<'info>,

    #[account(
        init,
        payer = author,
        mint::decimals = 0,
        mint::authority = author,
        mint::token_program = token_program,
        extensions::metadata_pointer::authority = author,
        extensions::metadata_pointer::metadata_address = mint,
    )]
    pub mint: InterfaceAccount<'info, MintInterface>,

    #[account(
        init,
        payer = author,
        associated_token::mint = mint,
        associated_token::authority = author,
        associated_token::token_program = token_program,
    )]
    pub token_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[event]
pub struct NotarizedEvent {
    pub author: Pubkey,
    pub mint: Pubkey,
    pub docname: String,
    pub version: u32,
    pub checksum: [u8; 32],
    pub timestamp: i64,
}

#[error_code]
pub enum NotaryError {
    #[msg("Document name cannot be empty")]
    EmptyDocName,
    #[msg("Checksum must be 32 bytes")]
    InvalidChecksum,
    #[msg("Failed to initialize metadata")]
    MetadataInitFailed,
}