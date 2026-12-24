import { useEffect } from 'react';
import { Toast, ToastContainer, Button } from 'react-bootstrap';

const ToastItem = ({ toast, onClose }) => {
    useEffect(() => {
        if (toast.show && toast.autoHide !== false) {
            const timer = setTimeout(() => {
                toast.onDismiss?.();
                onClose();
            }, 4000);
            return () => clearTimeout(timer);
        }
    }, [toast.show, toast.autoHide, toast.onDismiss, onClose]);

    const handleDismiss = () => {
        toast.onDismiss?.();
        onClose();
    };

    return (
        <Toast show={toast.show} onClose={handleDismiss} className="mb-2" role="status" aria-live="polite">
            <Toast.Header closeButton={true} className="border-0">
                <strong className="me-auto">{toast.title}</strong>
            </Toast.Header>
            <Toast.Body className="text-muted">
                <div className="mb-2">{toast.message}</div>
                {toast.action && (
                    <div className="d-flex gap-2 mt-3">
                        <Button
                            size="sm"
                            variant={toast.action.variant || 'primary'}
                            onClick={() => {
                                toast.action.onClick();
                                onClose();
                            }}
                        >
                            {toast.action.label}
                        </Button>
                        <Button
                            size="sm"
                            variant="outline-secondary"
                            onClick={handleDismiss}
                        >
                            Dismiss
                        </Button>
                    </div>
                )}
            </Toast.Body>
        </Toast>
    );
};

const ToastNotifications = ({ toasts, onCloseToast }) => {
    const sessionExpiredToasts = toasts.filter((toast) => toast.type === 'sessionExpiredWithAction');
    const regularToasts = toasts.filter((toast) => toast.type !== 'sessionExpiredWithAction');

    return (
        <>
            <ToastContainer position="top-end" className="p-3 portal-toast-container">
                {regularToasts.map((toast) => (
                    <ToastItem
                        key={toast.id}
                        toast={toast}
                        onClose={() => onCloseToast(toast.id)}
                    />
                ))}
            </ToastContainer>

            {sessionExpiredToasts.length > 0 && (
                <div className="portal-session-toast-overlay">
                    <div className="portal-session-toast-content">
                        {sessionExpiredToasts.map((toast) => (
                            <ToastItem
                                key={toast.id}
                                toast={toast}
                                onClose={() => onCloseToast(toast.id)}
                            />
                        ))}
                    </div>
                </div>
            )}
        </>
    );
};

export default ToastNotifications;
