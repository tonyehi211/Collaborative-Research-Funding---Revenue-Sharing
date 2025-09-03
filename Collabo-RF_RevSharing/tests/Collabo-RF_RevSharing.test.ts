import { describe, it, expect, beforeEach } from 'vitest';

// Mock Clarity testing environment
// In a real setup, you'd use @stacks/transactions and clarinet for testing
const mockClarityEnv = {
  currentBlock: 1,
  currentTx: 1,
  contracts: new Map(),
  accounts: {
    deployer: 'ST1HTBVD3JG9C05J7HBJTHGR0GGW7KXW28M5JS8QE',
    user1: 'ST2JHG361ZXG51QTKY2NQCVBPPRRE2KZB1HR05NNC',
    user2: 'ST2NEB84ASENDXKYGJPQW86YXQCEFEX2ZQPG87ND',
  },
  balances: new Map([
    ['ST1HTBVD3JG9C05J7HBJTHGR0GGW7KXW28M5JS8QE', 1000000],
    ['ST2JHG361ZXG51QTKY2NQCVBPPRRE2KZB1HR05NNC', 500000],
    ['ST2NEB84ASENDXKYGJPQW86YXQCEFEX2ZQPG87ND', 300000],
  ])
};

// Mock contract state
let contractState = {
  projectCounter: 0,
  transactionCounter: 0,
  projects: new Map(),
  projectCollaborators: new Map(),
  projectFunders: new Map(),
  userProjects: new Map(),
  revenueClaims: new Map()
};

// Mock contract functions
const mockContract = {
  createProject: (sender, title, description, fundingGoal, deadline) => {
    contractState.transactionCounter++;
    contractState.projectCounter++;
    const projectId = contractState.projectCounter;
    
    // Store project
    contractState.projects.set(projectId, {
      title,
      description,
      creator: sender,
      fundingGoal,
      currentFunding: 0,
      deadline,
      status: 'active',
      revenuePool: 0
    });
    
    // Add creator as collaborator with 70%
    const collabKey = `${projectId}-${sender}`;
    contractState.projectCollaborators.set(collabKey, {
      contributionPercentage: 70,
      role: 'Project Leader',
      joinedAt: contractState.transactionCounter
    });
    
    // Mark user as project member
    const userProjectKey = `${sender}-${projectId}`;
    contractState.userProjects.set(userProjectKey, { isMember: true });
    
    return { ok: projectId };
  },

  addCollaborator: (sender, projectId, collaborator, percentage, role) => {
    const project = contractState.projects.get(projectId);
    if (!project) return { err: 'not-found' };
    if (project.creator !== sender) return { err: 'unauthorized' };
    if (project.status !== 'active') return { err: 'project-not-active' };
    if (percentage > 100) return { err: 'invalid-percentage' };
    
    const collabKey = `${projectId}-${collaborator}`;
    if (contractState.projectCollaborators.has(collabKey)) {
      return { err: 'already-exists' };
    }
    
    contractState.transactionCounter++;
    contractState.projectCollaborators.set(collabKey, {
      contributionPercentage: percentage,
      role,
      joinedAt: contractState.transactionCounter
    });
    
    const userProjectKey = `${collaborator}-${projectId}`;
    contractState.userProjects.set(userProjectKey, { isMember: true });
    
    return { ok: true };
  },

  fundProject: (sender, projectId, amount) => {
    const project = contractState.projects.get(projectId);
    if (!project) return { err: 'not-found' };
    if (project.status !== 'active') return { err: 'project-not-active' };
    
    contractState.transactionCounter++;
    if (contractState.transactionCounter > project.deadline) {
      return { err: 'project-not-active' };
    }
    
    // Check balance
    const balance = mockClarityEnv.balances.get(sender) || 0;
    if (balance < amount) return { err: 'insufficient-funds' };
    
    // Update balances (simplified)
    mockClarityEnv.balances.set(sender, balance - amount);
    
    // Update project funding
    project.currentFunding += amount;
    
    // Record funder
    const funderKey = `${projectId}-${sender}`;
    contractState.projectFunders.set(funderKey, {
      amount,
      fundedAt: contractState.transactionCounter
    });
    
    // Check if funding goal reached
    if (project.currentFunding >= project.fundingGoal) {
      project.status = 'funded';
    }
    
    return { ok: true };
  },

  completeProject: (sender, projectId) => {
    const project = contractState.projects.get(projectId);
    if (!project) return { err: 'not-found' };
    if (project.creator !== sender) return { err: 'unauthorized' };
    if (project.status !== 'funded') return { err: 'project-not-active' };
    
    project.status = 'completed';
    return { ok: true };
  },

  addRevenue: (sender, projectId, amount) => {
    const project = contractState.projects.get(projectId);
    if (!project) return { err: 'not-found' };
    if (project.status !== 'completed') return { err: 'project-not-active' };
    
    // Check balance
    const balance = mockClarityEnv.balances.get(sender) || 0;
    if (balance < amount) return { err: 'insufficient-funds' };
    
    // Update balances
    mockClarityEnv.balances.set(sender, balance - amount);
    
    // Add to revenue pool
    project.revenuePool += amount;
    return { ok: true };
  },

  calculateUserRevenueShare: (projectId, user) => {
    const project = contractState.projects.get(projectId);
    if (!project) return { err: 'not-found' };
    
    const collabKey = `${projectId}-${user}`;
    const collaborator = contractState.projectCollaborators.get(collabKey);
    
    if (collaborator) {
      const share = Math.floor((project.revenuePool * collaborator.contributionPercentage) / 100);
      return { ok: share };
    }
    
    const funderKey = `${projectId}-${user}`;
    const funder = contractState.projectFunders.get(funderKey);
    
    if (funder) {
      // Funders get 10% of their funding proportion
      const funderShare = Math.floor((funder.amount * 10) / 100);
      const share = Math.floor((project.revenuePool * funderShare) / project.currentFunding);
      return { ok: share };
    }
    
    return { ok: 0 };
  },

  getClaimedAmount: (projectId, user) => {
    const claimKey = `${projectId}-${user}`;
    const claim = contractState.revenueClaims.get(claimKey);
    return claim ? claim.claimedAmount : 0;
  },

  claimRevenue: (sender, projectId) => {
    const project = contractState.projects.get(projectId);
    if (!project) return { err: 'not-found' };
    if (project.status !== 'completed') return { err: 'project-completed' };
    
    const shareResult = mockContract.calculateUserRevenueShare(projectId, sender);
    if (shareResult.err) return shareResult;
    
    const userShare = shareResult.ok;
    const alreadyClaimed = mockContract.getClaimedAmount(projectId, sender);
    const claimableAmount = userShare - alreadyClaimed;
    
    if (claimableAmount <= 0) return { err: 'insufficient-funds' };
    
    // Transfer to user (simplified)
    const balance = mockClarityEnv.balances.get(sender) || 0;
    mockClarityEnv.balances.set(sender, balance + claimableAmount);
    
    // Update claimed amount
    const claimKey = `${projectId}-${sender}`;
    contractState.revenueClaims.set(claimKey, { claimedAmount: userShare });
    
    return { ok: claimableAmount };
  },

  getProject: (projectId) => {
    return contractState.projects.get(projectId) || null;
  }
};

describe('Collaborative Research Funding Contract', () => {
  beforeEach(() => {
    // Reset contract state before each test
    contractState = {
      projectCounter: 0,
      transactionCounter: 0,
      projects: new Map(),
      projectCollaborators: new Map(),
      projectFunders: new Map(),
      userProjects: new Map(),
      revenueClaims: new Map()
    };
    
    // Reset balances
    mockClarityEnv.balances.set(mockClarityEnv.accounts.deployer, 1000000);
    mockClarityEnv.balances.set(mockClarityEnv.accounts.user1, 500000);
    mockClarityEnv.balances.set(mockClarityEnv.accounts.user2, 300000);
  });

  describe('Project Creation', () => {
    it('should create a new project successfully', () => {
      const result = mockContract.createProject(
        mockClarityEnv.accounts.deployer,
        'AI Research Project',
        'Research on machine learning algorithms',
        100000,
        50
      );

      expect(result.ok).toBe(1);
      
      const project = mockContract.getProject(1);
      expect(project).toBeDefined();
      expect(project.title).toBe('AI Research Project');
      expect(project.creator).toBe(mockClarityEnv.accounts.deployer);
      expect(project.status).toBe('active');
      expect(project.currentFunding).toBe(0);
    });
  });

  describe('Collaborator Management', () => {
    beforeEach(() => {
      mockContract.createProject(
        mockClarityEnv.accounts.deployer,
        'Test Project',
        'Test Description',
        100000,
        50
      );
    });

    it('should add a collaborator successfully', () => {
      const result = mockContract.addCollaborator(
        mockClarityEnv.accounts.deployer,
        1,
        mockClarityEnv.accounts.user1,
        20,
        'Researcher'
      );

      expect(result.ok).toBe(true);
    });

    it('should reject unauthorized collaborator addition', () => {
      const result = mockContract.addCollaborator(
        mockClarityEnv.accounts.user1, // Not the creator
        1,
        mockClarityEnv.accounts.user2,
        20,
        'Researcher'
      );

      expect(result.err).toBe('unauthorized');
    });

    it('should reject invalid percentage', () => {
      const result = mockContract.addCollaborator(
        mockClarityEnv.accounts.deployer,
        1,
        mockClarityEnv.accounts.user1,
        150, // Invalid percentage
        'Researcher'
      );

      expect(result.err).toBe('invalid-percentage');
    });
  });

  describe('Project Funding', () => {
    beforeEach(() => {
      mockContract.createProject(
        mockClarityEnv.accounts.deployer,
        'Test Project',
        'Test Description',
        100000,
        50
      );
    });

    it('should fund a project successfully', () => {
      const result = mockContract.fundProject(
        mockClarityEnv.accounts.user1,
        1,
        50000
      );

      expect(result.ok).toBe(true);
      
      const project = mockContract.getProject(1);
      expect(project.currentFunding).toBe(50000);
    });

    it('should mark project as funded when goal is reached', () => {
      mockContract.fundProject(mockClarityEnv.accounts.user1, 1, 100000);
      
      const project = mockContract.getProject(1);
      expect(project.status).toBe('funded');
    });
  });

  describe('Revenue Sharing', () => {
    beforeEach(() => {
      // Create and fully fund a project
      mockContract.createProject(
        mockClarityEnv.accounts.deployer,
        'Revenue Test',
        'Test Description',
        100000,
        50
      );
      
      mockContract.addCollaborator(
        mockClarityEnv.accounts.deployer,
        1,
        mockClarityEnv.accounts.user1,
        20,
        'Researcher'
      );
      
      mockContract.fundProject(mockClarityEnv.accounts.user2, 1, 100000);
      mockContract.completeProject(mockClarityEnv.accounts.deployer, 1);
      mockContract.addRevenue(mockClarityEnv.accounts.deployer, 1, 50000);
    });

    it('should calculate revenue share correctly for collaborators', () => {
      const creatorShare = mockContract.calculateUserRevenueShare(1, mockClarityEnv.accounts.deployer);
      const collabShare = mockContract.calculateUserRevenueShare(1, mockClarityEnv.accounts.user1);
      
      expect(creatorShare.ok).toBe(35000); // 70% of 50000
      expect(collabShare.ok).toBe(10000);  // 20% of 50000
    });

    it('should allow revenue claiming', () => {
      const initialBalance = mockClarityEnv.balances.get(mockClarityEnv.accounts.deployer);
      
      const result = mockContract.claimRevenue(mockClarityEnv.accounts.deployer, 1);
      
      expect(result.ok).toBe(35000);
      
      const newBalance = mockClarityEnv.balances.get(mockClarityEnv.accounts.deployer);
      expect(newBalance).toBe(initialBalance + 35000);
    });

    it('should prevent double claiming', () => {
      // First claim
      mockContract.claimRevenue(mockClarityEnv.accounts.deployer, 1);
      
      // Second claim should fail
      const result = mockContract.claimRevenue(mockClarityEnv.accounts.deployer, 1);
      expect(result.err).toBe('insufficient-funds');
    });

    it('should track claimed amounts correctly', () => {
      mockContract.claimRevenue(mockClarityEnv.accounts.deployer, 1);
      
      const claimedAmount = mockContract.getClaimedAmount(1, mockClarityEnv.accounts.deployer);
      expect(claimedAmount).toBe(35000);
    });
  });

  describe('Project Lifecycle', () => {
    it('should complete full project lifecycle', () => {
      // 1. Create project
      const createResult = mockContract.createProject(
        mockClarityEnv.accounts.deployer,
        'Full Lifecycle Test',
        'Complete project test',
        100000,
        50
      );
      expect(createResult.ok).toBe(1);

      // 2. Add collaborator
      const addCollabResult = mockContract.addCollaborator(
        mockClarityEnv.accounts.deployer,
        1,
        mockClarityEnv.accounts.user1,
        30,
        'Co-researcher'
      );
      expect(addCollabResult.ok).toBe(true);

      // 3. Fund project
      const fundResult = mockContract.fundProject(
        mockClarityEnv.accounts.user2,
        1,
        100000
      );
      expect(fundResult.ok).toBe(true);

      // 4. Complete project
      const completeResult = mockContract.completeProject(
        mockClarityEnv.accounts.deployer,
        1
      );
      expect(completeResult.ok).toBe(true);

      // 5. Add revenue
      const revenueResult = mockContract.addRevenue(
        mockClarityEnv.accounts.deployer,
        1,
        80000
      );
      expect(revenueResult.ok).toBe(true);

      // 6. Claim revenue
      const claimResult = mockContract.claimRevenue(
        mockClarityEnv.accounts.user1,
        1
      );
      expect(claimResult.ok).toBe(24000); // 30% of 80000

      const project = mockContract.getProject(1);
      expect(project.status).toBe('completed');
      expect(project.revenuePool).toBe(80000);
    });
  });
});