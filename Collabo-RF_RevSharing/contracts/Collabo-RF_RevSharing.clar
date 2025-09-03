;; Collaborative Research Funding & Revenue Sharing Contract
;; A smart contract for managing research project funding and revenue distribution

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-found (err u101))
(define-constant err-unauthorized (err u102))
(define-constant err-insufficient-funds (err u103))
(define-constant err-project-not-active (err u104))
(define-constant err-already-exists (err u105))
(define-constant err-invalid-percentage (err u106))
(define-constant err-project-completed (err u107))

;; Data Variables
(define-data-var project-counter uint u0)
(define-data-var transaction-counter uint u0)

;; Helper function to increment transaction counter
(define-private (increment-tx-counter)
    (let ((current-count (var-get transaction-counter)))
        (var-set transaction-counter (+ current-count u1))
        (+ current-count u1)
    )
)

;; Data Maps
(define-map projects
    { project-id: uint }
    {
        title: (string-ascii 100),
        description: (string-ascii 500),
        creator: principal,
        funding-goal: uint,
        current-funding: uint,
        deadline: uint,
        status: (string-ascii 20), ;; "active", "funded", "completed", "cancelled"
        revenue-pool: uint
    }
)

(define-map project-collaborators
    { project-id: uint, collaborator: principal }
    {
        contribution-percentage: uint,
        role: (string-ascii 50),
        joined-at: uint
    }
)

(define-map project-funders
    { project-id: uint, funder: principal }
    {
        amount: uint,
        funded-at: uint
    }
)

(define-map user-projects
    { user: principal, project-id: uint }
    { is-member: bool }
)

;; Revenue tracking
(define-map revenue-claims
    { project-id: uint, user: principal }
    { claimed-amount: uint }
)

;; Read-only functions

(define-read-only (get-project (project-id uint))
    (map-get? projects { project-id: project-id })
)

(define-read-only (get-project-collaborator (project-id uint) (collaborator principal))
    (map-get? project-collaborators { project-id: project-id, collaborator: collaborator })
)

(define-read-only (get-project-funder (project-id uint) (funder principal))
    (map-get? project-funders { project-id: project-id, funder: funder })
)

(define-read-only (get-user-project-membership (user principal) (project-id uint))
    (map-get? user-projects { user: user, project-id: project-id })
)

(define-read-only (get-project-counter)
    (var-get project-counter)
)

(define-read-only (get-transaction-counter)
    (var-get transaction-counter)
)

;; Helper function to get claimed amount for a user in a project
(define-read-only (get-claimed-amount (project-id uint) (user principal))
    (match (map-get? revenue-claims { project-id: project-id, user: user })
        revenue-claim (get claimed-amount revenue-claim)
        u0
    )
)

(define-read-only (calculate-user-revenue-share (project-id uint) (user principal))
    (let (
        (project (unwrap! (get-project project-id) (err err-not-found)))
        (collaborator (map-get? project-collaborators { project-id: project-id, collaborator: user }))
        (funder (map-get? project-funders { project-id: project-id, funder: user }))
        (revenue-pool (get revenue-pool project))
    )
    (if (is-some collaborator)
        (let ((contribution-pct (get contribution-percentage (unwrap-panic collaborator))))
            (ok (/ (* revenue-pool contribution-pct) u100))
        )
        (if (is-some funder)
            ;; Funders get 10% of their funding proportion
            (let (
                (funding-amount (get amount (unwrap-panic funder)))
                (total-funding (get current-funding project))
                (funder-share (/ (* funding-amount u10) u100))
            )
                (ok (/ (* revenue-pool funder-share) total-funding))
            )
            (ok u0)
        )
    ))
)

;; Public functions

(define-public (create-project (title (string-ascii 100)) (description (string-ascii 500)) (funding-goal uint) (deadline uint))
    (let (
        (project-id (+ (var-get project-counter) u1))
        (current-tx (increment-tx-counter))
    )
    (map-set projects
        { project-id: project-id }
        {
            title: title,
            description: description,
            creator: tx-sender,
            funding-goal: funding-goal,
            current-funding: u0,
            deadline: deadline,
            status: "active",
            revenue-pool: u0
        }
    )
    (map-set project-collaborators
        { project-id: project-id, collaborator: tx-sender }
        {
            contribution-percentage: u70, ;; Creator gets 70% by default
            role: "Project Leader",
            joined-at: current-tx
        }
    )
    (map-set user-projects
        { user: tx-sender, project-id: project-id }
        { is-member: true }
    )
    (var-set project-counter project-id)
    (ok project-id))
)

(define-public (add-collaborator (project-id uint) (collaborator principal) (contribution-percentage uint) (role (string-ascii 50)))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
        (current-tx (increment-tx-counter))
    )
    (asserts! (is-eq (get creator project) tx-sender) err-unauthorized)
    (asserts! (is-eq (get status project) "active") err-project-not-active)
    (asserts! (<= contribution-percentage u100) err-invalid-percentage)
    (asserts! (is-none (get-project-collaborator project-id collaborator)) err-already-exists)
    
    (map-set project-collaborators
        { project-id: project-id, collaborator: collaborator }
        {
            contribution-percentage: contribution-percentage,
            role: role,
            joined-at: current-tx
        }
    )
    (map-set user-projects
        { user: collaborator, project-id: project-id }
        { is-member: true }
    )
    (ok true))
)

(define-public (fund-project (project-id uint) (amount uint))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
        (current-tx (increment-tx-counter))
    )
    (asserts! (is-eq (get status project) "active") err-project-not-active)
    ;; Simple deadline check using transaction counter
    (asserts! (<= current-tx (get deadline project)) err-project-not-active)
    
    ;; Transfer STX from funder to contract
    (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
    
    ;; Update project funding
    (let (
        (new-funding (+ (get current-funding project) amount))
        (updated-project (merge project { current-funding: new-funding }))
    )
    (map-set projects { project-id: project-id } updated-project)
    
    ;; Record funder contribution
    (map-set project-funders
        { project-id: project-id, funder: tx-sender }
        {
            amount: amount,
            funded-at: current-tx
        }
    )
    
    ;; Check if funding goal is reached
    (if (>= new-funding (get funding-goal project))
        (map-set projects 
            { project-id: project-id } 
            (merge updated-project { status: "funded" })
        )
        true
    )
    (ok true)))
)

(define-public (complete-project (project-id uint))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
    )
    (asserts! (is-eq (get creator project) tx-sender) err-unauthorized)
    (asserts! (is-eq (get status project) "funded") err-project-not-active)
    
    (map-set projects
        { project-id: project-id }
        (merge project { status: "completed" })
    )
    (ok true))
)

(define-public (add-revenue (project-id uint) (amount uint))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
    )
    (asserts! (is-eq (get status project) "completed") err-project-not-active)
    
    ;; Transfer revenue to contract
    (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
    
    ;; Update revenue pool
    (map-set projects
        { project-id: project-id }
        (merge project { revenue-pool: (+ (get revenue-pool project) amount) })
    )
    (ok true))
)

(define-public (claim-revenue (project-id uint))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
    )
    (asserts! (is-eq (get status project) "completed") err-project-completed)
    
    (let (
        (user-share-result (unwrap! (calculate-user-revenue-share project-id tx-sender) err-not-found))
        (already-claimed (get-claimed-amount project-id tx-sender))
        (claimable-amount (- user-share-result already-claimed))
    )
    (asserts! (> claimable-amount u0) err-insufficient-funds)
    
    ;; Transfer revenue share to user
    (try! (as-contract (stx-transfer? claimable-amount tx-sender tx-sender)))
    
    ;; Update claimed amount to total user share
    (map-set revenue-claims
        { project-id: project-id, user: tx-sender }
        { claimed-amount: user-share-result }
    )
    (ok claimable-amount)))
)

(define-public (withdraw-funding (project-id uint))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
        (funder-info (unwrap! (get-project-funder project-id tx-sender) err-not-found))
    )
    (asserts! (is-eq (get status project) "cancelled") err-project-not-active)
    
    ;; Return funding to the funder
    (try! (as-contract (stx-transfer? (get amount funder-info) tx-sender tx-sender)))
    
    ;; Remove funder record
    (map-delete project-funders { project-id: project-id, funder: tx-sender })
    (ok true))
)

;; Admin functions

(define-public (cancel-project (project-id uint))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
    )
    (asserts! (or (is-eq (get creator project) tx-sender) 
                  (is-eq contract-owner tx-sender)) err-unauthorized)
    
    (map-set projects
        { project-id: project-id }
        (merge project { status: "cancelled" })
    )
    (ok true))
)

;; Additional helper functions for better project management

(define-public (update-collaborator-percentage (project-id uint) (collaborator principal) (new-percentage uint))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
        (existing-collab (unwrap! (get-project-collaborator project-id collaborator) err-not-found))
    )
    (asserts! (is-eq (get creator project) tx-sender) err-unauthorized)
    (asserts! (is-eq (get status project) "active") err-project-not-active)
    (asserts! (<= new-percentage u100) err-invalid-percentage)
    
    (map-set project-collaborators
        { project-id: project-id, collaborator: collaborator }
        (merge existing-collab { contribution-percentage: new-percentage })
    )
    (ok true))
)

(define-public (set-project-deadline (project-id uint) (new-deadline uint))
    (let (
        (project (unwrap! (get-project project-id) err-not-found))
    )
    (asserts! (is-eq (get creator project) tx-sender) err-unauthorized)
    (asserts! (is-eq (get status project) "active") err-project-not-active)
    
    (map-set projects
        { project-id: project-id }
        (merge project { deadline: new-deadline })
    )
    (ok true))
)