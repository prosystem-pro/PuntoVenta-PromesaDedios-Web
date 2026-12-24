import { Component, Input, Output, EventEmitter, inject, signal, computed, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CompraServicio } from '../../../Servicios/compra.service';
import { CompraDetalleCompleto } from '../../../Modelos/compra.modelo';
import { Entorno } from '../../../Entorno/Entorno';
import { AlertaServicio } from '../../../Servicios/alerta.service';
import { ServicioConfiguracion } from '../../../Servicios/configuracion.service';
import { ComprobanteAbonoModal } from '../comprobante-abono-modal/comprobante-abono-modal';
import { MotivoModal } from '../../compartidos/motivo-modal/motivo-modal';
import { ServicioAutenticacion } from '../../../Servicios/auth.service';

@Component({
    selector: 'app-pago-modal',
    standalone: true,
    imports: [CommonModule, FormsModule, ComprobanteAbonoModal, MotivoModal],
    templateUrl: './pago-modal.html',
    styleUrl: './pago-modal.css'
})
export class PagoModal implements OnChanges {
    private servicioCompra = inject(CompraServicio);
    private servicioAlerta = inject(AlertaServicio);
    private servicioConfig = inject(ServicioConfiguracion);
    private servicioAuth = inject(ServicioAutenticacion);

    // El switch "¿afecta caja?" del abono solo lo ve el propietario (SuperAdmin) o un rol
    // con el permiso 'MarcarNoAfectaCaja' (recurso 'CompraNoAfectaCaja'). tieneAcceso ya
    // incluye a SuperAdmin.
    esOwnerAdmin = computed(() => this.servicioAuth.tieneAcceso('CompraNoAfectaCaja'));

    @Input() visible = false;
    @Input() compraId: number | null = null;
    @Output() cerrar = new EventEmitter<void>();

    colorSistema = Entorno.ColorSistema;
    detalle = signal<CompraDetalleCompleto | null>(null);
    cargando = signal(false);

    // Form fields for new payment
    nuevoMedioPago = 'Efectivo';
    nuevoValor = 0;
    nuevoNumeroReferencia = '';
    nuevoBanco = '';
    // Apertura de caja activa del usuario. null = no hay caja abierta (bloquea el abono).
    nuevoCodigoCaja: number | null = null;
    // true = el abono resta en caja (default). false = pagado fuera de caja por el dueño.
    nuevoAfectaCaja = true;

    abonosTemporales = signal<any[]>([]);

    mostrarComprobante = signal(false);
    codigoComprobante = signal<number | null>(null);

    // Anular pago (motivo)
    mostrarAnularPago = signal(false);
    pagoAnularId = signal<number | null>(null);
    anulandoPago = signal(false);

    mediosPago = ['Efectivo', 'Tarjeta de Crédito', 'Transferencia', 'Cheque'];

    constructor() { }

    async ngOnChanges(changes: SimpleChanges) {
        if (changes['visible']?.currentValue && this.compraId) {
            // Limpiar datos previos antes de cargar los nuevos para evitar cruces
            this.detalle.set(null);
            this.abonosTemporales.set([]);
            this.limpiarFormulario();
            await this.cargarDetalle();
        }
    }

    limpiarFormulario() {
        this.nuevoMedioPago = 'Efectivo';
        this.nuevoValor = 0;
        this.nuevoNumeroReferencia = '';
        this.nuevoBanco = '';
        this.nuevoAfectaCaja = true;
    }

    async cargarDetalle() {
        if (!this.compraId) return;
        this.cargando.set(true);
        try {
            const res = await this.servicioCompra.obtenerDetalle(this.compraId);
            if (res.success && res.data) {
                const data: any = res.data;
                // El API devuelve el proveedor bajo 'Proveedor_CodigoProveedor';
                // lo mapeamos a 'Proveedor' para mostrar nombre y telefono.
                const proveedor = data.Proveedor_CodigoProveedor || data.Proveedor || null;
                this.detalle.set({ ...data, Proveedor: proveedor });
            } else {
                this.detalle.set(null);
            }

            // Resolver la caja del turno abierto con el helper (soporta caja compartida:
            // el turno pudo abrirlo otro usuario asignado). El API compra/abonar espera CodigoCaja.
            const turno = await this.servicioConfig.resolverTurnoActual();
            this.nuevoCodigoCaja = turno?.CodigoCaja ?? null;
        } finally {
            this.cargando.set(false);
        }
    }

    bloquearTeclasInvalidas(event: KeyboardEvent) {
        if (['-', '+', 'e', 'E'].includes(event.key)) {
            event.preventDefault();
        }
    }

    private requiereReferencia(medio: string): boolean {
        return medio === 'Tarjeta de Crédito' || medio === 'Transferencia' || medio === 'Cheque';
    }

    agregarPago() {
        if (!this.compraId) return;

        // Sin caja abierta no se puede registrar el abono.
        if (!this.nuevoCodigoCaja) {
            this.servicioAlerta.MostrarAlerta('No hay una caja abierta. Solicite que abran el turno de su caja asignada.');
            return;
        }

        if (Number(this.nuevoValor) <= 0) {
            this.servicioAlerta.MostrarAlerta('El Valor debe ser mayor a 0.');
            return;
        }

        if (this.requiereReferencia(this.nuevoMedioPago) && !(this.nuevoNumeroReferencia || '').trim()) {
            this.servicioAlerta.MostrarAlerta('El campo Referencia es obligatorio para la forma de pago seleccionada.');
            return;
        }

        const saldoPendiente = Number(this.detalle()?.SaldoPendiente || 0);
        const sumaTemporales = this.abonosTemporales().reduce((acc, a) => acc + Number(a.MontoAbono || 0), 0);
        const saldoDisponible = saldoPendiente - sumaTemporales;
        if (Number(this.nuevoValor) > saldoDisponible) {
            this.servicioAlerta.MostrarAlerta(`El monto ingresado supera el saldo pendiente actual (Q ${saldoDisponible.toFixed(2)}).`);
            return;
        }

        const medioPagoMap: any = {
            'Efectivo': 1,
            'Tarjeta de Crédito': 2,
            'Transferencia': 3,
            'Cheque': 4
        };

        const nuevoAbono = {
            CodigoCompra: this.compraId,
            MontoAbono: this.nuevoValor,
            MetodoPago: medioPagoMap[this.nuevoMedioPago] || 1,
            NombreMedioPago: this.nuevoMedioPago,
            CodigoCaja: this.nuevoCodigoCaja,
            NumeroReferencia: this.nuevoNumeroReferencia,
            Banco: this.nuevoBanco,
            AfectaCaja: this.esOwnerAdmin() ? this.nuevoAfectaCaja : true,
            FechaPago: new Date().toLocaleDateString(), // Solo para previsualización
            EsNuevo: true
        };

        this.abonosTemporales.update(lista => [...lista, nuevoAbono]);

        // Limpiar campos
        this.nuevoValor = 0;
        this.nuevoNumeroReferencia = '';
        this.nuevoBanco = '';
    }

    removerAbonoTemporal(index: number) {
        this.abonosTemporales.update(lista => lista.filter((_, i) => i !== index));
    }

    async onGuardar() {
        const temporales = this.abonosTemporales();
        if (temporales.length === 0) {
            this.servicioAlerta.MostrarAlerta('Debe agregar al menos un abono antes de guardar.');
            return;
        }

        const total = temporales.reduce((acc, a) => acc + Number(a.MontoAbono || 0), 0);
        const detalle = temporales.length === 1
            ? `Se registrará 1 abono por un total de Q ${total.toFixed(2)}.`
            : `Se registrarán ${temporales.length} abonos por un total de Q ${total.toFixed(2)}.`;
        const confirmado = await this.servicioAlerta.Confirmacion(
            '¿Desea confirmar el registro del abono?',
            detalle,
            'Confirmar',
            'Cancelar'
        );
        if (!confirmado) return;

        this.cargando.set(true);
        try {
            let exitos = 0;
            for (const abono of temporales) {
                const payload = {
                    CodigoCompra: abono.CodigoCompra,
                    MontoAbono: abono.MontoAbono,
                    MetodoPago: abono.MetodoPago,
                    CodigoCaja: abono.CodigoCaja,
                    NumeroReferencia: abono.NumeroReferencia,
                    Banco: abono.Banco,
                    AfectaCaja: abono.AfectaCaja
                };
                try {
                    const res = await this.servicioCompra.registrarAbono(payload);
                    if (res.success) {
                        exitos++;
                        this.abonosTemporales.update(lista => lista.filter(a => a !== abono));
                    } else {
                        this.servicioAlerta.MostrarError(res);
                        break;
                    }
                } catch (errorAbono) {
                    this.servicioAlerta.MostrarError(errorAbono);
                    break;
                }
            }

            if (exitos > 0) {
                this.servicioAlerta.MostrarExito(`Se registraron ${exitos} abono(s) correctamente`);
                await this.cargarDetalle();
                if (this.abonosTemporales().length === 0) this.onCerrar();
            }
        } finally {
            this.cargando.set(false);
        }
    }

    // TC-810: el pago de compra anulado trae motivo → se muestra el ícono para verlo.
    tieneMotivoAnulacion(pago: any): boolean {
        return pago?.Estatus === 'ANULADO' && !!(pago?.MotivoAnulacion && String(pago.MotivoAnulacion).trim());
    }

    // TC-810: popup con motivo + usuario + fecha/hora de la anulación del pago de compra.
    verMotivoAnulacion(pago: any) {
        const motivo = String(pago?.MotivoAnulacion || '').trim();
        if (!motivo) return;
        this.servicioAlerta.MostrarMotivoAnulacion(motivo, pago?.UsuarioAnulacion, pago?.FechaAnulacion);
    }

    abrirAnularPago(pago: any) {
        const id = pago.CodigoPagoProveedor || pago.CodigoAbono;
        if (!id) return;
        this.pagoAnularId.set(id);
        this.mostrarAnularPago.set(true);
    }

    cerrarAnularPago() {
        if (this.anulandoPago()) return;
        this.mostrarAnularPago.set(false);
        this.pagoAnularId.set(null);
    }

    async confirmarAnularPago(ev: { motivo: string; metodo: number }) {
        const id = this.pagoAnularId();
        if (!id) return;
        this.anulandoPago.set(true);
        try {
            const turno = await this.servicioConfig.resolverTurnoActual();
            if (!turno) {
                this.servicioAlerta.MostrarError('No hay una caja abierta para registrar la anulación.');
                return;
            }
            const res = await this.servicioCompra.anularPago(id, ev.motivo, turno.CodigoAperturaCaja, ev.metodo);
            if (res.success) {
                this.servicioAlerta.MostrarExito(res.message || 'Pago anulado correctamente.');
                this.mostrarAnularPago.set(false);
                this.pagoAnularId.set(null);
                await this.cargarDetalle();
            } else {
                this.servicioAlerta.MostrarError(res);
            }
        } catch (error) {
            this.servicioAlerta.MostrarError(error);
        } finally {
            this.anulandoPago.set(false);
        }
    }

    imprimirTicket(pago: any) {
        const id = pago.CodigoPagoProveedor || pago.CodigoAbono;
        if (!id) return;
        this.codigoComprobante.set(id);
        this.mostrarComprobante.set(true);
    }

    cerrarComprobante() {
        this.mostrarComprobante.set(false);
        this.codigoComprobante.set(null);
    }

    private tieneInformacionPendiente(): boolean {
        if (this.abonosTemporales().length > 0) return true;
        if (Number(this.nuevoValor) > 0) return true;
        if ((this.nuevoNumeroReferencia || '').trim() !== '') return true;
        if ((this.nuevoBanco || '').trim() !== '') return true;
        return false;
    }

    async onCerrar() {
        if (this.tieneInformacionPendiente()) {
            const continuar = await this.servicioAlerta.Confirmacion(
                '¿Cerrar sin guardar?',
                'Si cierra esta ventana, la información cargada no se guardará y se perderán los cambios realizados.',
                'Cerrar',
                'Cancelar'
            );
            if (!continuar) return;
        }
        this.detalle.set(null);
        this.abonosTemporales.set([]);
        this.limpiarFormulario();
        this.cerrar.emit();
    }
}
