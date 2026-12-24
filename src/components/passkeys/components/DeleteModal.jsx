import { useEffect, useState } from 'react';
import { Alert, Button, Form, Modal } from 'react-bootstrap';
import { FaExclamationTriangle } from 'react-icons/fa';

/**
 * Confirmation modal for removing a passkey or sign-in verification method.
 */
const DeleteModal = ({
    show,
    passkey,
    onConfirm,
    onCancel,
    lockoutWarning = '',
    title = 'Delete Passkey',
    confirmLabel = 'Delete Passkey',
    warningText = "This action cannot be undone. You'll need to set up a new passkey if you want to use passkey authentication again.",
    sessionNote = "If you used this passkey to sign in, deleting it means you'll need to complete multifactor authentication (MFA) again.",
}) => {
    const [accepted, setAccepted] = useState(false);
    useEffect(() => setAccepted(false), [show, passkey?.id]);

    return (
        <Modal show={show} onHide={onCancel} centered>
            <Modal.Header closeButton>
                <Modal.Title>{title}</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <div className="d-flex align-items-center mb-3">
                    <FaExclamationTriangle className="text-warning me-3" size={24} aria-hidden="true" />
                    <div>
                        <p className="mb-2">
                            Are you sure you want to remove <strong>&ldquo;{passkey?.name || 'Unknown'}&rdquo;</strong>?
                        </p>
                        <p className="text-muted small mb-2">
                            {warningText}
                        </p>
                        <p className="text-muted small mb-0">
                            {sessionNote}
                        </p>
                    </div>
                </div>
                {lockoutWarning ? (
                    <Alert variant="danger" className="mb-0">
                        <p>{lockoutWarning}</p>
                        <Form.Check
                            id="accept-lockout-risk"
                            type="checkbox"
                            checked={accepted}
                            onChange={(event) => setAccepted(event.target.checked)}
                            label="I know my password and have another way to verify my identity."
                        />
                    </Alert>
                ) : null}
            </Modal.Body>
            <Modal.Footer>
                <Button variant="secondary" onClick={onCancel}>
                    Cancel
                </Button>
                <Button variant="danger" onClick={onConfirm} disabled={Boolean(lockoutWarning) && !accepted}>
                    {confirmLabel}
                </Button>
            </Modal.Footer>
        </Modal>
    );
};

export default DeleteModal;
