    // SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title AcademicValidator
 * @dev Blockchain-based certificate authenticity verifier for academia.
 * Institutions can issue verifiable certificates stored immutably on Core Blockchain.
 */
contract AcademicValidator {
    uint256 public constant MAX_STUDENT_NAME_LENGTH = 128;
    uint256 public constant MAX_COURSE_LENGTH = 256;
    uint256 public constant MAX_IPFS_CID_LENGTH = 128;
    address public institution; // owner (college)
    address public pendingInstitution;
    uint256 public pendingInstitutionRequestedAt;
    uint256 public totalCertificatesIssued;
    uint256 public totalCertificatesRevoked;
    uint256 public totalActiveCertificates;

    struct Certificate {
        string studentName;
        string course;
        string ipfsCID; // proof file CID
        uint256 timestamp;
        address issuer;
    }

    // address => list of issued certificates
    mapping(address => Certificate[]) private certificates;
    mapping(bytes32 => bool) private issuedCertificateIds;
    mapping(bytes32 => bool) private revokedCertificateIds;
    mapping(bytes32 => uint256) private certificateIndexPlusOne;
    mapping(bytes32 => uint256) private revokedAt;
    mapping(bytes32 => address) private revokedBy;
    mapping(address => uint256) public certificatesIssuedBy;
    mapping(address => uint256) public activeCertificateCount;
    mapping(address => uint256) public revokedCertificateCount;

    // Event emitted whenever a certificate is issued
    event CertificateIssued(
        bytes32 indexed certificateId,
        address indexed student,
        string studentName,
        string course,
        string ipfsCID,
        uint256 timestamp,
        address indexed issuer
    );
    event InstitutionTransferred(
        address indexed previousInstitution,
        address indexed newInstitution,
        uint256 transferredAt
    );
    event InstitutionTransferRequested(
        address indexed currentInstitution,
        address indexed pendingInstitution,
        uint256 requestedAt
    );
    event InstitutionTransferCancelled(
        address indexed institution,
        address indexed cancelledInstitution,
        uint256 cancelledAt
    );
    event InstitutionTransferDeclined(
        address indexed institution,
        address indexed declinedInstitution,
        uint256 declinedAt
    );
    event CertificateRevoked(
        bytes32 indexed certificateId,
        address indexed student,
        address indexed revokedBy,
        string ipfsCID,
        uint256 timestamp
    );

    modifier onlyInstitution() {
        require(msg.sender == institution, "Only institution can perform this action");
        _;
    }

    constructor() {
        institution = msg.sender;
    }

    function transferInstitution(address newInstitution) external onlyInstitution {
        require(newInstitution != address(0), "New institution is required");
        require(newInstitution != institution, "Institution is already active");
        require(newInstitution != pendingInstitution, "Institution transfer is already pending");
        require(pendingInstitution == address(0), "Another institution transfer is pending");
        pendingInstitution = newInstitution;
        pendingInstitutionRequestedAt = block.timestamp;
        emit InstitutionTransferRequested(institution, newInstitution, block.timestamp);
    }

    function acceptInstitutionTransfer() external {
        require(msg.sender == pendingInstitution, "Only pending institution can accept");
        address previousInstitution = institution;
        institution = pendingInstitution;
        pendingInstitution = address(0);
        pendingInstitutionRequestedAt = 0;
        emit InstitutionTransferred(previousInstitution, institution, block.timestamp);
    }

    function cancelInstitutionTransfer() external onlyInstitution {
        require(pendingInstitution != address(0), "No institution transfer is pending");
        address cancelledInstitution = pendingInstitution;
        pendingInstitution = address(0);
        pendingInstitutionRequestedAt = 0;
        emit InstitutionTransferCancelled(institution, cancelledInstitution, block.timestamp);
    }

    function declineInstitutionTransfer() external {
        require(msg.sender == pendingInstitution, "Only pending institution can decline");
        address declinedInstitution = pendingInstitution;
        pendingInstitution = address(0);
        pendingInstitutionRequestedAt = 0;
        emit InstitutionTransferDeclined(institution, declinedInstitution, block.timestamp);
    }

    function getInstitutionTransferStatus()
        external
        view
        returns (address current, address pending, uint256 requestedAt)
    {
        return (institution, pendingInstitution, pendingInstitutionRequestedAt);
    }

    function institutionTransferPending() external view returns (bool) {
        return pendingInstitution != address(0);
    }

    function getStudentCertificateSummary(address student)
        external
        view
        returns (uint256 total, uint256 active, uint256 revoked)
    {
        return (
            certificates[student].length,
            activeCertificateCount[student],
            revokedCertificateCount[student]
        );
    }

    function hasActiveCertificates(address student) external view returns (bool) {
        return activeCertificateCount[student] != 0;
    }

    function getInstitutionCertificateSummary()
        external
        view
        returns (uint256 issued, uint256 active, uint256 revoked)
    {
        return (totalCertificatesIssued, totalActiveCertificates, totalCertificatesRevoked);
    }

    /**
     * @notice Issue a new certificate for a student.
     */
    function issueCertificate(
        address student,
        string memory studentName,
        string memory course,
        string memory ipfsCID
    ) external onlyInstitution {
        require(student != address(0), "Student address is required");
        require(bytes(studentName).length != 0, "Student name is required");
        require(bytes(course).length != 0, "Course is required");
        require(bytes(ipfsCID).length != 0, "IPFS CID is required");
        require(_hasNonWhitespace(studentName), "Student name cannot be blank");
        require(_hasNonWhitespace(course), "Course cannot be blank");
        require(_hasNonWhitespace(ipfsCID), "IPFS CID cannot be blank");
        require(bytes(studentName).length <= MAX_STUDENT_NAME_LENGTH, "Student name is too long");
        require(bytes(course).length <= MAX_COURSE_LENGTH, "Course is too long");
        require(bytes(ipfsCID).length <= MAX_IPFS_CID_LENGTH, "IPFS CID is too long");

        bytes32 certificateId = getCertificateId(student, ipfsCID);
        require(!issuedCertificateIds[certificateId], "Certificate already issued");
        issuedCertificateIds[certificateId] = true;

        Certificate memory cert = Certificate({
            studentName: studentName,
            course: course,
            ipfsCID: ipfsCID,
            timestamp: block.timestamp,
            issuer: msg.sender
        });

        certificates[student].push(cert);
        totalCertificatesIssued += 1;
        totalActiveCertificates += 1;
        certificatesIssuedBy[msg.sender] += 1;
        activeCertificateCount[student] += 1;
        certificateIndexPlusOne[certificateId] = certificates[student].length;
        emit CertificateIssued(
            certificateId, student, studentName, course, ipfsCID, block.timestamp, msg.sender
        );
    }

    function _hasNonWhitespace(string memory value) private pure returns (bool) {
        bytes memory content = bytes(value);
        for (uint256 index = 0; index < content.length; index++) {
            if (uint8(content[index]) > 32) return true;
        }
        return false;
    }

    /**
     * @notice Get all certificates issued to a given student.
     */
    function getCertificates(address student)
        external
        view
        returns (Certificate[] memory)
    {
        return certificates[student];
    }

    /**
     * @notice Returns total certificates issued for a student.
     */
    function getCertificateCount(address student) external view returns (uint256) {
        return certificates[student].length;
    }

    function getCertificate(address student, uint256 index)
        external
        view
        returns (Certificate memory)
    {
        require(index < certificates[student].length, "Certificate index out of bounds");
        return certificates[student][index];
    }

    function getCertificateById(address student, string calldata ipfsCID)
        external
        view
        returns (Certificate memory)
    {
        uint256 indexPlusOne = certificateIndexPlusOne[getCertificateId(student, ipfsCID)];
        require(indexPlusOne != 0, "Certificate is not issued");
        return certificates[student][indexPlusOne - 1];
    }

    function getCertificateIssuer(address student, string calldata ipfsCID)
        external
        view
        returns (address)
    {
        bytes32 certificateId = getCertificateId(student, ipfsCID);
        uint256 indexPlusOne = certificateIndexPlusOne[certificateId];
        require(indexPlusOne != 0, "Certificate is not issued");
        return certificates[student][indexPlusOne - 1].issuer;
    }

    function getCertificateIndex(address student, string calldata ipfsCID)
        external
        view
        returns (uint256)
    {
        uint256 indexPlusOne = certificateIndexPlusOne[getCertificateId(student, ipfsCID)];
        require(indexPlusOne != 0, "Certificate is not issued");
        return indexPlusOne - 1;
    }

    function getCertificatesPage(address student, uint256 offset, uint256 limit)
        external
        view
        returns (Certificate[] memory page)
    {
        require(limit > 0 && limit <= 100, "Page limit must be between 1 and 100");
        uint256 count = certificates[student].length;
        require(offset <= count, "Page offset out of bounds");
        uint256 remaining = count - offset;
        uint256 end = offset + (limit > remaining ? remaining : limit);
        page = new Certificate[](end - offset);
        for (uint256 index = offset; index < end; index++) {
            page[index - offset] = certificates[student][index];
        }
    }

    function getCertificatePageCount(address student, uint256 pageSize)
        external
        view
        returns (uint256)
    {
        require(pageSize > 0 && pageSize <= 100, "Page size must be between 1 and 100");
        uint256 count = certificates[student].length;
        return count == 0 ? 0 : ((count - 1) / pageSize) + 1;
    }

    function isCertificateIssued(address student, string calldata ipfsCID)
        external
        view
        returns (bool)
    {
        return issuedCertificateIds[getCertificateId(student, ipfsCID)];
    }

    function getCertificateId(address student, string memory ipfsCID)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(student, ipfsCID));
    }

    function revokeCertificate(address student, string calldata ipfsCID) external onlyInstitution {
        bytes32 certificateId = getCertificateId(student, ipfsCID);
        require(issuedCertificateIds[certificateId], "Certificate is not issued");
        require(!revokedCertificateIds[certificateId], "Certificate is already revoked");
        revokedCertificateIds[certificateId] = true;
        revokedAt[certificateId] = block.timestamp;
        revokedBy[certificateId] = msg.sender;
        activeCertificateCount[student] -= 1;
        revokedCertificateCount[student] += 1;
        totalCertificatesRevoked += 1;
        totalActiveCertificates -= 1;
        emit CertificateRevoked(certificateId, student, msg.sender, ipfsCID, block.timestamp);
    }

    function isCertificateValid(address student, string calldata ipfsCID)
        external
        view
        returns (bool)
    {
        bytes32 certificateId = getCertificateId(student, ipfsCID);
        return issuedCertificateIds[certificateId] && !revokedCertificateIds[certificateId];
    }

    function isCertificateRevoked(address student, string calldata ipfsCID)
        external
        view
        returns (bool)
    {
        return revokedCertificateIds[getCertificateId(student, ipfsCID)];
    }

    function getCertificateRevocationTime(address student, string calldata ipfsCID)
        external
        view
        returns (uint256)
    {
        bytes32 certificateId = getCertificateId(student, ipfsCID);
        require(issuedCertificateIds[certificateId], "Certificate is not issued");
        return revokedAt[certificateId];
    }

    function getCertificateStatus(address student, string calldata ipfsCID)
        external
        view
        returns (bool issued, bool revoked)
    {
        bytes32 certificateId = getCertificateId(student, ipfsCID);
        return (issuedCertificateIds[certificateId], revokedCertificateIds[certificateId]);
    }

    function getRevocationDetails(address student, string calldata ipfsCID)
        external
        view
        returns (bool revoked, uint256 timestamp, address revoker)
    {
        bytes32 certificateId = getCertificateId(student, ipfsCID);
        return (
            revokedCertificateIds[certificateId],
            revokedAt[certificateId],
            revokedBy[certificateId]
        );
    }

    function getCertificateAudit(address student, string calldata ipfsCID)
        external
        view
        returns (Certificate memory certificate, bool revoked, uint256 revocationTime, address revoker)
    {
        bytes32 certificateId = getCertificateId(student, ipfsCID);
        uint256 indexPlusOne = certificateIndexPlusOne[certificateId];
        require(indexPlusOne != 0, "Certificate is not issued");
        return (
            certificates[student][indexPlusOne - 1],
            revokedCertificateIds[certificateId],
            revokedAt[certificateId],
            revokedBy[certificateId]
        );
    }

    function getCertificateTimeline(address student, string calldata ipfsCID)
        external
        view
        returns (uint256 issuedAt, uint256 revokedAtTimestamp, address issuer, bool revoked)
    {
        bytes32 certificateId = getCertificateId(student, ipfsCID);
        uint256 indexPlusOne = certificateIndexPlusOne[certificateId];
        require(indexPlusOne != 0, "Certificate is not issued");
        Certificate storage certificate = certificates[student][indexPlusOne - 1];
        return (
            certificate.timestamp,
            revokedAt[certificateId],
            certificate.issuer,
            revokedCertificateIds[certificateId]
        );
    }
}
