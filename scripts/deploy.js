const hre = require("hardhat");

async function main() {
  const AcademicValidator = await hre.ethers.getContractFactory("AcademicValidator");
  const validator = await AcademicValidator.deploy();

  await validator.deployed();
  console.log("AcademicValidator deployed to:", validator.address);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
