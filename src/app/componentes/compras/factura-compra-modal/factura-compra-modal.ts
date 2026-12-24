import { Component, Input, Output, EventEmitter, signal, OnChanges, SimpleChanges, inject, ElementRef, ViewChild } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { Entorno } from '../../../Entorno/Entorno';
import { AlertaServicio } from '../../../Servicios/alerta.service';
import { CompraServicio } from '../../../Servicios/compra.service';
import { ImpresionService } from '../../../Servicios/impresion.service';
import { FacturaCompra } from '../../../Modelos/compra.modelo';
// jspdf y html2canvas se cargan de forma dinamica dentro de descargarPdf()
// para no incluirlos en el bundle inicial (solo se usan al descargar el PDF).

// Comprobante/factura de una compra. Carga por CodigoCompra y permite imprimir/descargar.
@Component({
    selector: 'app-factura-compra-modal',
    standalone: true,
    imports: [CommonModule],
    providers: [DatePipe],
    templateUrl: './factura-compra-modal.html',
    styleUrl: './factura-compra-modal.css'
})
export class FacturaCompraModal implements OnChanges {
    private servicioCompra = inject(CompraServicio);
    private servicioAlerta = inject(AlertaServicio);
    private impresion = inject(ImpresionService);
    private datePipe = inject(DatePipe);

    // Muestra una fecha que puede venir cruda (Date/ISO) o YA formateada como string
    // 'dd/MM/yyyy HH:mm' (del API, p.ej. hora en zona Guatemala). Si no es parseable como
    // Date, se asume ya formateada y se devuelve tal cual; asi el pipe 'date' nunca lanza.
    mostrarFecha(valor: any, formato: string = 'dd/MM/yyyy HH:mm'): string {
        if (!valor) return '';
        const s = String(valor).trim();
        const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2}))?/);
        if (m) {
            const [, dd, MM, yyyy, hh, mi] = m;
            return (formato.includes('HH') && hh !== undefined)
                ? `${dd}/${MM}/${yyyy} ${hh}:${mi}`
                : `${dd}/${MM}/${yyyy}`;
        }
        const fecha = new Date(s);
        if (!isNaN(fecha.getTime())) {
            return this.datePipe.transform(fecha, formato) ?? s;
        }
        return s;
    }

    @Input() visible = false;
    @Input() codigoCompra: number | null = null;
    // Modo "data directa": si viene la factura ya cargada (p.ej. desde Caja), se usa tal cual
    // y no se hace fetch por codigoCompra.
    @Input() datosDirectos: FacturaCompra | null = null;
    @Input() colorSistema = Entorno.ColorSistema;

    @Output() cerrar = new EventEmitter<void>();

    @ViewChild('ticket') ticket!: ElementRef<HTMLElement>;

    logoUrl = Entorno.LogoFactura;
    data = signal<FacturaCompra | null>(null);
    cargando = signal(false);
    generandoPdf = signal(false);

    async ngOnChanges(changes: SimpleChanges): Promise<void> {
        if (changes['visible']?.currentValue) {
            if (this.datosDirectos) {
                this.data.set(this.datosDirectos);
            } else if (this.codigoCompra) {
                this.data.set(null);
                await this.cargar();
            }
        }
    }

    private async cargar() {
        if (!this.codigoCompra) return;
        this.cargando.set(true);
        try {
            const res = await this.servicioCompra.obtenerFactura(this.codigoCompra);
            if (res.success && res.data) {
                this.data.set(res.data);
            } else {
                this.servicioAlerta.MostrarError(res, 'No se pudo obtener la factura de la compra');
            }
        } catch (error: any) {
            this.servicioAlerta.MostrarError(error, 'No se pudo obtener la factura de la compra');
        } finally {
            this.cargando.set(false);
        }
    }

    imprimir() {
        const d = this.data();
        if (d) {
            this.impresion.imprimirFacturaCompra(d);
        } else {
            window.print();
        }
    }

    async descargarPdf() {
        if (!this.ticket) return;
        this.generandoPdf.set(true);
        try {
            const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([
                import('html2canvas'),
                import('jspdf')
            ]);
            const canvas = await html2canvas(this.ticket.nativeElement, {
                scale: 2,
                backgroundColor: '#ffffff',
                useCORS: true
            });
            const imgData = canvas.toDataURL('image/png');
            const anchoMm = 80;
            const altoMm = (canvas.height * anchoMm) / canvas.width;
            const pdf = new jsPDF({ unit: 'mm', format: [anchoMm, altoMm] });
            pdf.addImage(imgData, 'PNG', 0, 0, anchoMm, altoMm);
            const doc = this.data()?.DatosComprobante?.Documento || 'compra';
            pdf.save(`FacturaCompra_${doc}.pdf`);
        } catch (error) {
            this.servicioAlerta.MostrarError(error, 'No se pudo generar el PDF');
        } finally {
            this.generandoPdf.set(false);
        }
    }

    onCerrar() {
        this.cerrar.emit();
    }
}
