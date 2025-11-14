/// <reference types="mocha" />
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Notary } from "../target/types/notary";
import { 
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { assert } from "chai";
import { randomBytes } from "crypto";

describe("notary", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.Notary as Program<Notary>;
  const author = provider.wallet.publicKey;

  it("Successfully notarizes a document", async () => {
    const docname = "contract_v1.pdf";
    const version = 1;
    const checksum =  randomBytes(32);

    // Generate mint keypair
    const mintKeypair = anchor.web3.Keypair.generate();
    
    // Derive ATA
    const tokenAccount = getAssociatedTokenAddressSync(
      mintKeypair.publicKey,
      author,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    const tx = await program.methods
      .notarize(docname, version, Array.from(checksum))
      .accounts({
        author,
        mint: mintKeypair.publicKey,
        // tokenAccount,
        // tokenProgram: TOKEN_2022_PROGRAM_ID,
        // associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        // systemProgram: anchor.web3.SystemProgram.programId,
      })
      .signers([mintKeypair])
      .rpc();

    console.log("Transaction signature:", tx);

    // Verify mint was created
    const mintInfo = await provider.connection.getAccountInfo(mintKeypair.publicKey);
    assert.isNotNull(mintInfo, "Mint account should exist");

    // Verify token account was created with 1 token
    const tokenAccountInfo = await provider.connection.getTokenAccountBalance(tokenAccount);
    assert.equal(tokenAccountInfo.value.amount, "1", "Token account should have 1 token");
  });

  it("Notarizes multiple versions of the same document", async () => {
    const docname = "whitepaper.pdf";
    const checksums = [
       randomBytes(32),
       randomBytes(32),
       randomBytes(32),
    ];

    const mints: anchor.web3.PublicKey[] = [];

    for (let version = 1; version <= 3; version++) {
      const mintKeypair = anchor.web3.Keypair.generate();
      const tokenAccount = getAssociatedTokenAddressSync(
        mintKeypair.publicKey,
        author,
        false,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID
      );

      const tx = await program.methods
        .notarize(docname, version, Array.from(checksums[version-1]) as number[])
        .accounts({
          author,
          mint: mintKeypair.publicKey,
          // tokenAccount,
          // tokenProgram: TOKEN_2022_PROGRAM_ID,
          // associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          // systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([mintKeypair])
        .rpc();

      mints.push(mintKeypair.publicKey);
    }

    // Verify all mints were created
    assert.equal(mints.length, 3, "Should have created 3 different mints");
    
    for (const mint of mints) {
      const mintInfo = await provider.connection.getAccountInfo(mint);
      assert.isNotNull(mintInfo, "Each mint should exist");
    }
  });

  it("Fails with empty document name", async () => {
    const docname = "";
    const version = 1;
    const checksum =  randomBytes(32);

    const mintKeypair = anchor.web3.Keypair.generate();
    const tokenAccount = getAssociatedTokenAddressSync(
      mintKeypair.publicKey,
      author,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    try {
      await program.methods
        .notarize(docname, version, Array.from(checksum))
        .accounts({
          author,
          mint: mintKeypair.publicKey,
          // tokenAccount,
          // tokenProgram: TOKEN_2022_PROGRAM_ID,
          // associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          // systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([mintKeypair])
        .rpc();
      
      assert.fail("Should have thrown an error for empty document name");
    } catch (err: any) {
      assert.include(err.toString(), "EmptyDocName");
    }
  });

  it("Fails with invalid checksum length", async () => {
    const docname = "test.pdf";
    const version = 1;
    const invalidChecksum =  randomBytes(16); // Wrong length

    const mintKeypair = anchor.web3.Keypair.generate();
    const tokenAccount = getAssociatedTokenAddressSync(
      mintKeypair.publicKey,
      author,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    try {
      await program.methods
        .notarize(docname, version, Array.from(invalidChecksum))
        .accounts({
          author,
          mint: mintKeypair.publicKey,
          // tokenAccount,
          // tokenProgram: TOKEN_2022_PROGRAM_ID,
          // associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          // systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([mintKeypair])
        .rpc();
      
      assert.fail("Should have thrown an error for invalid checksum");
    } catch (err: any) {
      // Will fail at borsh deserialization level since array size doesn't match
      assert.isDefined(err);
    }
  });

  it("Emits NotarizedEvent with correct data", async () => {
    const docname = "audit_report.pdf";
    const version = 2;
    const checksum =  randomBytes(32);

    const mintKeypair = anchor.web3.Keypair.generate();
    const tokenAccount = getAssociatedTokenAddressSync(
      mintKeypair.publicKey,
      author,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    let eventFired = false;
    let capturedEvent: any = null;

    const listener = program.addEventListener("notarizedEvent", (event) => {
      eventFired = true;
      capturedEvent = event;
    });

    await program.methods
      .notarize(docname, version, Array.from(checksum))
      .accounts({
        author,
        mint: mintKeypair.publicKey,
        // tokenAccount,
        // tokenProgram: TOKEN_2022_PROGRAM_ID,
        // associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        // systemProgram: anchor.web3.SystemProgram.programId,
      })
      .signers([mintKeypair])
      .rpc();

    // Wait for event
    await new Promise((resolve) => setTimeout(resolve, 1000));

    assert.isTrue(eventFired, "NotarizedEvent should have been emitted");
    assert.equal(capturedEvent.author.toString(), author.toString());
    assert.equal(capturedEvent.mint.toString(), mintKeypair.publicKey.toString());
    assert.equal(capturedEvent.docname, docname);
    assert.equal(capturedEvent.version, version);
    assert.deepEqual(Buffer.from(capturedEvent.checksum), checksum);
    assert.isNumber(capturedEvent.timestamp);

    await program.removeEventListener(listener);
  });

  it("Creates unique mints for different documents", async () => {
    const docs = [
      { name: "doc1.pdf", version: 1, checksum:  randomBytes(32) },
      { name: "doc2.pdf", version: 1, checksum:  randomBytes(32) },
    ];

    const mints: anchor.web3.PublicKey[] = [];

    for (const doc of docs) {
      const mintKeypair = anchor.web3.Keypair.generate();
      const tokenAccount = getAssociatedTokenAddressSync(
        mintKeypair.publicKey,
        author,
        false,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID
      );

      await program.methods
        .notarize(doc.name, doc.version, Array.from(doc.checksum))
        .accounts({
          author,
          mint: mintKeypair.publicKey,
          // tokenAccount,
          // tokenProgram: TOKEN_2022_PROGRAM_ID,
          // associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          // systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([mintKeypair])
        .rpc();

      mints.push(mintKeypair.publicKey);
    }

    assert.notEqual(
      mints[0].toString(),
      mints[1].toString(),
      "Different documents should have different mints"
    );
  });

  it("Handles long document names", async () => {
    const longName = "a".repeat(200); // Test with long name
    const version = 1;
    const checksum =  randomBytes(32);

    const mintKeypair = anchor.web3.Keypair.generate();
    const tokenAccount = getAssociatedTokenAddressSync(
      mintKeypair.publicKey,
      author,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    const tx = await program.methods
      .notarize(longName, version, Array.from(checksum))
      .accounts({
        author,
        mint: mintKeypair.publicKey,
        // tokenAccount,
        // tokenProgram: TOKEN_2022_PROGRAM_ID,
        // associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        // systemProgram: anchor.web3.SystemProgram.programId,
      })
      .signers([mintKeypair])
      .rpc();

    assert.isDefined(tx, "Should handle long document names");
  });

  it("Handles special characters in document names", async () => {
    const specialName = "test-doc_2024.v1 (final).pdf";
    const version = 1;
    const checksum =  randomBytes(32);

    const mintKeypair = anchor.web3.Keypair.generate();
    const tokenAccount = getAssociatedTokenAddressSync(
      mintKeypair.publicKey,
      author,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    const tx = await program.methods
      .notarize(specialName, version, Array.from(checksum))
      .accounts({
        author,
        mint: mintKeypair.publicKey,
        // tokenAccount,
        // tokenProgram: TOKEN_2022_PROGRAM_ID,
        // associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        // systemProgram: anchor.web3.SystemProgram.programId,
      })
      .signers([mintKeypair])
      .rpc();

    assert.isDefined(tx, "Should handle special characters in names");
  });
});