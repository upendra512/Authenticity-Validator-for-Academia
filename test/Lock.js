const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("AcademicValidator", function () {
  async function deployValidator() {
    const [institution, student, outsider, successor] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("AcademicValidator");
    const validator = await factory.deploy();
    await validator.deployed();
    return { validator, institution, student, outsider, successor };
  }

  it("records and returns certificates issued by the institution", async function () {
    const { validator, institution, student } = await deployValidator();

    const transaction = await validator.issueCertificate(
      student.address,
      "Ada",
      "Computer Science",
      "bafy-proof"
    );
    const issuanceReceipt = await transaction.wait();
    const issuanceBlock = await ethers.provider.getBlock(issuanceReceipt.blockNumber);
    await expect(transaction).to.emit(validator, "CertificateIssued").withArgs(
      await validator.getCertificateId(student.address, "bafy-proof"),
      student.address,
      "Ada",
      "Computer Science",
      "bafy-proof",
      issuanceBlock.timestamp,
      institution.address
    );
    const receipt = await transaction.wait();
    expect(receipt.events[0].args.certificateId).to.equal(
      await validator.getCertificateId(student.address, "bafy-proof")
    );

    expect(await validator.getCertificateCount(student.address)).to.equal(1);
    expect(await validator.totalCertificatesIssued()).to.equal(1);
    expect(await validator.totalCertificatesRevoked()).to.equal(0);
    expect(await validator.totalActiveCertificates()).to.equal(1);
    const institutionSummary = await validator.getInstitutionCertificateSummary();
    expect(institutionSummary.issued).to.equal(1);
    expect(institutionSummary.active).to.equal(1);
    expect(institutionSummary.revoked).to.equal(0);
    expect(await validator.certificatesIssuedBy(institution.address)).to.equal(1);
    const certificates = await validator.getCertificates(student.address);
    expect(certificates[0].studentName).to.equal("Ada");
    expect(certificates[0].course).to.equal("Computer Science");
    expect(certificates[0].ipfsCID).to.equal("bafy-proof");
    expect(certificates[0].timestamp).to.be.gt(0);
    expect(certificates[0].issuer).to.equal(institution.address);
  });

  it("rejects issuance from non-institution accounts", async function () {
    const { validator, institution, student, outsider } = await deployValidator();

    await expect(
      validator.connect(outsider).issueCertificate(
        student.address,
        "Ada",
        "Computer Science",
        "bafy-proof"
      )
    ).to.be.revertedWith("Only institution can perform this action");
  });

  it("rejects incomplete certificate data", async function () {
    const { validator, student, outsider } = await deployValidator();

    await expect(
      validator.issueCertificate(ethers.constants.AddressZero, "Ada", "CS", "cid")
    ).to.be.revertedWith("Student address is required");
    await expect(
      validator.issueCertificate(student.address, "", "CS", "cid")
    ).to.be.revertedWith("Student name is required");
    await expect(
      validator.issueCertificate(student.address, "Ada", "", "cid")
    ).to.be.revertedWith("Course is required");
    await expect(
      validator.issueCertificate(student.address, "Ada", "CS", "")
    ).to.be.revertedWith("IPFS CID is required");
  });

  it("rejects whitespace-only certificate metadata", async function () {
    const { validator, student } = await deployValidator();
    await expect(
      validator.issueCertificate(student.address, " \t", "CS", "cid")
    ).to.be.revertedWith("Student name cannot be blank");
    await expect(
      validator.issueCertificate(student.address, "Ada", "\n ", "cid")
    ).to.be.revertedWith("Course cannot be blank");
    await expect(
      validator.issueCertificate(student.address, "Ada", "CS", " \r")
    ).to.be.revertedWith("IPFS CID cannot be blank");
  });

  it("rejects oversized certificate metadata", async function () {
    const { validator, student } = await deployValidator();
    await expect(
      validator.issueCertificate(student.address, "A".repeat(129), "CS", "cid")
    ).to.be.revertedWith("Student name is too long");
    await expect(
      validator.issueCertificate(student.address, "Ada", "C".repeat(257), "cid")
    ).to.be.revertedWith("Course is too long");
    await expect(
      validator.issueCertificate(student.address, "Ada", "CS", "c".repeat(129))
    ).to.be.revertedWith("IPFS CID is too long");
  });

  it("prevents duplicate certificate records", async function () {
    const { validator, student } = await deployValidator();
    await validator.issueCertificate(student.address, "Ada", "CS", "bafy-proof");

    expect(await validator.isCertificateIssued(student.address, "bafy-proof")).to.equal(true);
    await expect(
      validator.issueCertificate(student.address, "Ada", "CS", "bafy-proof")
    ).to.be.revertedWith("Certificate already issued");
  });

  it("exposes a deterministic certificate identifier", async function () {
    const { validator, student } = await deployValidator();
    const encoded = ethers.utils.defaultAbiCoder.encode(
      ["address", "string"],
      [student.address, "bafy-proof"]
    );
    expect(await validator.getCertificateId(student.address, "bafy-proof")).to.equal(
      ethers.utils.keccak256(encoded)
    );
  });

  it("revokes an issued certificate without deleting its audit record", async function () {
    const { validator, institution, student, outsider } = await deployValidator();
    await validator.issueCertificate(student.address, "Ada", "CS", "bafy-proof");
    expect(await validator.isCertificateValid(student.address, "bafy-proof")).to.equal(true);
    expect(await validator.activeCertificateCount(student.address)).to.equal(1);
    expect(await validator.revokedCertificateCount(student.address)).to.equal(0);

    await expect(
      validator.connect(outsider).revokeCertificate(student.address, "bafy-proof")
    ).to.be.revertedWith("Only institution can perform this action");
    const certificateId = await validator.getCertificateId(student.address, "bafy-proof");
    const revocation = await validator.revokeCertificate(student.address, "bafy-proof");
    const revocationReceipt = await revocation.wait();
    const revocationBlock = await ethers.provider.getBlock(revocationReceipt.blockNumber);
    await expect(revocation)
      .to.emit(validator, "CertificateRevoked")
      .withArgs(certificateId, student.address, institution.address, "bafy-proof", revocationBlock.timestamp);
    expect(await validator.isCertificateValid(student.address, "bafy-proof")).to.equal(false);
    expect(await validator.activeCertificateCount(student.address)).to.equal(0);
    expect(await validator.revokedCertificateCount(student.address)).to.equal(1);
    expect(await validator.totalCertificatesRevoked()).to.equal(1);
    expect(await validator.totalActiveCertificates()).to.equal(0);
    const details = await validator.getRevocationDetails(student.address, "bafy-proof");
    expect(details.revoked).to.equal(true);
    expect(details.timestamp).to.be.gt(0);
    expect(details.revoker).to.equal(institution.address);
    expect(await validator.getCertificateCount(student.address)).to.equal(1);
    await expect(
      validator.revokeCertificate(student.address, "bafy-proof")
    ).to.be.revertedWith("Certificate is already revoked");
  });

  it("distinguishes missing, active, and revoked certificates", async function () {
    const { validator, student } = await deployValidator();
    expect(await validator.getCertificateStatus(student.address, "bafy-proof")).to.deep.equal([
      false,
      false,
    ]);
    await validator.issueCertificate(student.address, "Ada", "CS", "bafy-proof");
    expect(await validator.getCertificateStatus(student.address, "bafy-proof")).to.deep.equal([
      true,
      false,
    ]);
    await validator.revokeCertificate(student.address, "bafy-proof");
    expect(await validator.isCertificateRevoked(student.address, "bafy-proof")).to.equal(true);
    expect(await validator.getCertificateRevocationTime(student.address, "bafy-proof")).to.be.gt(0);
    expect(await validator.getCertificateStatus(student.address, "bafy-proof")).to.deep.equal([
      true,
      true,
    ]);
    const summary = await validator.getStudentCertificateSummary(student.address);
    expect(summary.total).to.equal(1);
    expect(summary.active).to.equal(0);
    expect(summary.revoked).to.equal(1);
    expect(await validator.hasActiveCertificates(student.address)).to.equal(false);
  });

  it("returns certificate and revocation evidence in one audit lookup", async function () {
    const { validator, institution, student } = await deployValidator();
    await validator.issueCertificate(student.address, "Ada", "CS", "bafy-proof");
    await validator.revokeCertificate(student.address, "bafy-proof");

    const audit = await validator.getCertificateAudit(student.address, "bafy-proof");
    expect(audit.certificate.studentName).to.equal("Ada");
    expect(audit.revoked).to.equal(true);
    expect(audit.revocationTime).to.be.gt(0);
    expect(audit.revoker).to.equal(institution.address);
    const timeline = await validator.getCertificateTimeline(student.address, "bafy-proof");
    expect(timeline.issuedAt).to.be.gt(0);
    expect(timeline.revokedAtTimestamp).to.equal(audit.revocationTime);
    expect(timeline.issuer).to.equal(institution.address);
    expect(timeline.revoked).to.equal(true);
    await expect(validator.getCertificateAudit(student.address, "missing")).to.be.revertedWith(
      "Certificate is not issued"
    );
  });

  it("supports bounded certificate lookup", async function () {
    const { validator, student } = await deployValidator();
    await validator.issueCertificate(student.address, "Ada", "CS", "bafy-proof");

    const certificate = await validator.getCertificate(student.address, 0);
    expect(certificate.ipfsCID).to.equal("bafy-proof");
    await expect(validator.getCertificate(student.address, 1)).to.be.revertedWith(
      "Certificate index out of bounds"
    );
  });

  it("looks up an issued certificate by its public identifier inputs", async function () {
    const { validator, student } = await deployValidator();
    await validator.issueCertificate(student.address, "Ada", "CS", "cid-1");
    await validator.issueCertificate(student.address, "Ada", "Math", "cid-2");

    const certificate = await validator.getCertificateById(student.address, "cid-2");
    expect(certificate.course).to.equal("Math");
    expect(await validator.getCertificateIssuer(student.address, "cid-2")).to.equal(
      (await ethers.getSigners())[0].address
    );
    expect(await validator.getCertificateIndex(student.address, "cid-2")).to.equal(1);
    await expect(validator.getCertificateById(student.address, "missing")).to.be.revertedWith(
      "Certificate is not issued"
    );
  });

  it("paginates certificate history with bounded page sizes", async function () {
    const { validator, student, outsider } = await deployValidator();
    await validator.issueCertificate(student.address, "Ada", "CS", "cid-1");
    await validator.issueCertificate(student.address, "Ada", "Math", "cid-2");
    await validator.issueCertificate(student.address, "Ada", "Physics", "cid-3");

    const page = await validator.getCertificatesPage(student.address, 1, 2);
    expect(page.map((certificate) => certificate.ipfsCID)).to.deep.equal(["cid-2", "cid-3"]);
    await expect(validator.getCertificatesPage(student.address, 0, 0)).to.be.revertedWith(
      "Page limit must be between 1 and 100"
    );
    await expect(validator.getCertificatesPage(student.address, 4, 1)).to.be.revertedWith(
      "Page offset out of bounds"
    );
    const finalPage = await validator.getCertificatesPage(student.address, 2, 2);
    expect(finalPage.map((certificate) => certificate.ipfsCID)).to.deep.equal(["cid-3"]);
    expect(await validator.getCertificatePageCount(student.address, 2)).to.equal(2);
    expect(await validator.getCertificatePageCount(outsider.address, 2)).to.equal(0);
    await expect(validator.getCertificatePageCount(student.address, 0)).to.be.revertedWith(
      "Page size must be between 1 and 100"
    );
  });

  it("rotates institution authority safely", async function () {
    const { validator, institution, student, outsider, successor } = await deployValidator();

    const transfer = await validator.transferInstitution(successor.address);
    const transferReceipt = await transfer.wait();
    const transferBlock = await ethers.provider.getBlock(transferReceipt.blockNumber);
    await expect(transfer)
      .to.emit(validator, "InstitutionTransferRequested")
      .withArgs(institution.address, successor.address, transferBlock.timestamp);
    await validator.issueCertificate(student.address, "Ada", "CS", "old-key");
    await expect(
      validator.connect(outsider).acceptInstitutionTransfer()
    ).to.be.revertedWith("Only pending institution can accept");
    const acceptance = await validator.connect(successor).acceptInstitutionTransfer();
    const acceptanceReceipt = await acceptance.wait();
    const acceptanceBlock = await ethers.provider.getBlock(acceptanceReceipt.blockNumber);
    await expect(acceptance)
      .to.emit(validator, "InstitutionTransferred")
      .withArgs(institution.address, successor.address, acceptanceBlock.timestamp);
    await expect(
      validator.issueCertificate(student.address, "Ada", "CS", "retired-key")
    ).to.be.revertedWith("Only institution can perform this action");
    await validator.connect(successor).issueCertificate(student.address, "Ada", "CS", "new-key");
    expect(await validator.getCertificateCount(student.address)).to.equal(2);
    expect((await validator.getCertificate(student.address, 0)).issuer).to.equal(institution.address);
    expect((await validator.getCertificate(student.address, 1)).issuer).to.equal(successor.address);
    expect(await validator.pendingInstitution()).to.equal(ethers.constants.AddressZero);

    await expect(
      validator.connect(successor).transferInstitution(ethers.constants.AddressZero)
    ).to.be.revertedWith("New institution is required");
  });

  it("lets the institution cancel a pending authority transfer", async function () {
    const { validator, institution, outsider, successor } = await deployValidator();
    await validator.transferInstitution(successor.address);
    expect(await validator.institutionTransferPending()).to.equal(true);
    const transferStatus = await validator.getInstitutionTransferStatus();
    expect(transferStatus.current).to.equal(institution.address);
    expect(transferStatus.pending).to.equal(successor.address);
    expect(transferStatus.requestedAt).to.be.gt(0);
    expect(await validator.pendingInstitutionRequestedAt()).to.be.gt(0);

    await expect(validator.connect(outsider).cancelInstitutionTransfer()).to.be.revertedWith(
      "Only institution can perform this action"
    );
    const cancellation = await validator.cancelInstitutionTransfer();
    const cancellationReceipt = await cancellation.wait();
    const cancellationBlock = await ethers.provider.getBlock(cancellationReceipt.blockNumber);
    await expect(cancellation)
      .to.emit(validator, "InstitutionTransferCancelled")
      .withArgs(institution.address, successor.address, cancellationBlock.timestamp);
    expect(await validator.pendingInstitution()).to.equal(ethers.constants.AddressZero);
    expect(await validator.pendingInstitutionRequestedAt()).to.equal(0);
    await expect(validator.connect(successor).acceptInstitutionTransfer()).to.be.revertedWith(
      "Only pending institution can accept"
    );
    await expect(validator.cancelInstitutionTransfer()).to.be.revertedWith(
      "No institution transfer is pending"
    );
    expect(await validator.institutionTransferPending()).to.equal(false);
  });

  it("rejects duplicate pending authority requests", async function () {
    const { validator, outsider, successor } = await deployValidator();
    await validator.transferInstitution(successor.address);
    await expect(validator.transferInstitution(successor.address)).to.be.revertedWith(
      "Institution transfer is already pending"
    );
    await expect(validator.transferInstitution(outsider.address)).to.be.revertedWith(
      "Another institution transfer is pending"
    );
  });

  it("lets the proposed institution decline a transfer", async function () {
    const { validator, institution, outsider, successor } = await deployValidator();
    await validator.transferInstitution(successor.address);
    await expect(validator.connect(outsider).declineInstitutionTransfer()).to.be.revertedWith(
      "Only pending institution can decline"
    );
    const decline = await validator.connect(successor).declineInstitutionTransfer();
    const declineReceipt = await decline.wait();
    const declineBlock = await ethers.provider.getBlock(declineReceipt.blockNumber);
    await expect(decline)
      .to.emit(validator, "InstitutionTransferDeclined")
      .withArgs(institution.address, successor.address, declineBlock.timestamp);
    expect(await validator.pendingInstitution()).to.equal(ethers.constants.AddressZero);
  });
});
