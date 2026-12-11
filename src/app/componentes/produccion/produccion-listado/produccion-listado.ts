import { Component, OnInit, signal, inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ProduccionServicio } from '../../../Servicios/produccion.service';
import { PedidoProduccion } from '../../../Modelos/produccion.modelo';
import { Entorno } from '../../../Entorno/Entorno';
import { AlertaServicio } from '../../../Servicios/alerta.service';
import { ServicioAutenticacion } from '../../../Servicios/auth.service';
import { PedidoCrearModal } from './pedido-crear-modal/pedido-crear-modal';
// xlsx se carga de forma dinamica dentro de exportarExcel() para no incluirlo en el bundle inicial.

@Component({
    selector: 'app-produccion-listado',
    standalone: true,
    imports: [CommonModule, FormsModule, PedidoCrearModal],
    templateUrl: './produccion-listado.html',
    styleUrl: './produccion-listado.css'
})
export class ProduccionListado implements OnInit {
    private servicioProduccion = inject(ProduccionServicio);
    private servicioAlerta = inject(AlertaServicio);
    private servicioAuth = inject(ServicioAutenticacion);
    private router = inject(Router);

    colorSistema = Entorno.ColorSistema;

    // Solo el SuperAdmin ve el botón de eliminar pedido (pedido de Walter/Roberto).
    esSuperAdmin = computed(() => this.servicioAuth.usuarioActual()?.SuperAdmin === 1);

    vista = signal<'listado' | 'crear'>('listado');
    pedidos = signal<PedidoProduccion[]>([]);
    cargando = signal(false);

    // Filtros
    fechaInicioInput = signal('');
    fechaFinalInput = signal('');
    fechaInicioFiltro = signal('');
    fechaFinalFiltro = signal('');
    busqueda = signal('');

    // Paginación
    paginaActual = signal(1);
    itemsPorPagina = signal(7);

    // Ordenamiento
    columnaOrden = signal<string>('');
    ordenAscendente = signal<boolean>(true);

    ordenar(columna: string) {
        if (this.columnaOrden() === columna) {
            this.ordenAscendente.set(!this.ordenAscendente());
        } else {
            this.columnaOrden.set(columna);
            this.ordenAscendente.set(true);
        }
        this.paginaActual.set(1);
    }

    constructor() { }

    async ngOnInit() {
        await this.cargarPedidos();
    }

    async cargarPedidos() {
        // Validaciones de fecha
        const inicioValue = this.fechaInicioInput();
        const finValue = this.fechaFinalInput();

        if (inicioValue && finValue && inicioValue > finValue) {
            this.servicioAlerta.MostrarError('La fecha de inicio no puede ser mayor a la fecha final');
            return;
        }

        this.cargando.set(true);
        // Aplicamos los filtros de fecha manualmente al presionar buscar
        this.fechaInicioFiltro.set(inicioValue);
        this.fechaFinalFiltro.set(finValue);

        try {
            const res = await this.servicioProduccion.listarPedidos();
            if (res.success) {
                this.pedidos.set(res.data || []);
                this.paginaActual.set(1);
            }
        } finally {
            this.cargando.set(false);
        }
    }

    listadoFiltrado = computed(() => {
        const text = this.busqueda().toLowerCase().trim();
        const inicio = this.fechaInicioFiltro();
        const fin = this.fechaFinalFiltro();

        let filtrados = this.pedidos().filter(p => {
            // Filtrado por texto
            const coincideTexto =
                p.CodigoPedidoProduccion?.toString().includes(text) ||
                p.Nombre?.toLowerCase().includes(text) ||
                p.NumeroVenta?.toLowerCase().includes(text) ||
                p.Origen?.toLowerCase().includes(text) ||
                p.Observaciones?.toLowerCase().includes(text);

            if (!coincideTexto) return false;

            // Filtrado por fecha (solo si se ingresaron fechas)
            if (p.FechaEntrega) {
                const fechaPedido = p.FechaEntrega.split('T')[0];
                if (inicio && fechaPedido < inicio) return false;
                if (fin && fechaPedido > fin) return false;
            }

            return true;
        });

        // Ordenamiento
        const columna = this.columnaOrden();
        if (columna) {
            filtrados = [...filtrados].sort((a: any, b: any) => {
                let valA: any;
                let valB: any;
                if (columna === 'Estado') {
                    valA = this.obtenerTextoEstado(a).toLowerCase();
                    valB = this.obtenerTextoEstado(b).toLowerCase();
                } else {
                    valA = a[columna];
                    valB = b[columna];
                    if (typeof valA === 'string') {
                        valA = valA.toLowerCase();
                        valB = (valB || '').toLowerCase();
                    }
                }
                if (valA == null) return this.ordenAscendente() ? -1 : 1;
                if (valB == null) return this.ordenAscendente() ? 1 : -1;
                if (valA < valB) return this.ordenAscendente() ? -1 : 1;
                if (valA > valB) return this.ordenAscendente() ? 1 : -1;
                return 0;
            });
        }

        return filtrados;
    });

    // Paginación computada
    rangoInicio = computed(() => {
        if (this.totalRegistros() === 0) return 0;
        return (this.paginaActual() - 1) * this.itemsPorPagina() + 1;
    });

    rangoFin = computed(() => {
        return Math.min(this.paginaActual() * this.itemsPorPagina(), this.totalRegistros());
    });

    pedidosPaginados = computed(() => {
        const inicio = (this.paginaActual() - 1) * this.itemsPorPagina();
        const fin = inicio + this.itemsPorPagina();
        return this.listadoFiltrado().slice(inicio, fin);
    });

    totalRegistros = computed(() => this.listadoFiltrado().length);
    totalPaginas = computed(() => Math.ceil(this.totalRegistros() / this.itemsPorPagina()));

    paginasVisibles = computed(() => {
        const actual = this.paginaActual();
        const total = this.totalPaginas();

        if (total <= 5) return Array.from({ length: total }, (_, i) => i + 1);

        if (actual <= 3) return [1, 2, 3, 4, '...', total];
        if (actual >= total - 2) return [1, '...', total - 3, total - 2, total - 1, total];

        return [1, '...', actual - 1, actual, actual + 1, '...', total];
    });

    irAPagina(p: number) {
        if (p > 0 && p <= this.totalPaginas()) {
            this.paginaActual.set(p);
        }
    }

    paginaAnterior() {
        if (this.paginaActual() > 1) {
            this.paginaActual.update(p => p - 1);
        }
    }

    paginaSiguiente() {
        if (this.paginaActual() < this.totalPaginas()) {
            this.paginaActual.update(p => p + 1);
        }
    }

    async iniciarPedido(id: number) {
        const res = await this.servicioProduccion.iniciarProduccion(id);
        if (res.success) {
            this.servicioAlerta.MostrarExito(res.message);
            await this.cargarPedidos();
        } else {
            this.servicioAlerta.MostrarError(res.message);
        }
    }

    // Eliminar pedido (solo SuperAdmin). Acción destructiva: se confirma antes.
    async eliminarPedido(pedido: PedidoProduccion) {
        const confirmado = await this.servicioAlerta.Confirmacion(
            '¿Eliminar pedido?',
            `Se eliminará el pedido #${pedido.CodigoPedidoProduccion} (${pedido.Nombre || 'Consumidor Final'}). Esta acción no se puede deshacer.`,
            'Sí, eliminar',
            'Cancelar'
        );
        if (!confirmado) return;

        try {
            const res = await this.servicioProduccion.eliminarPedido(pedido.CodigoPedidoProduccion);
            if (res.success) {
                this.servicioAlerta.MostrarExito(res.message || 'Pedido eliminado correctamente');
                await this.cargarPedidos();
            } else {
                this.servicioAlerta.MostrarError(res.message);
            }
        } catch (error: any) {
            this.servicioAlerta.MostrarError(error?.response?.data?.message || 'No se pudo eliminar el pedido');
        }
    }

    cantidadEnProceso = computed(() => {
        return this.pedidos().filter(p => p.Estado === 'EN_PROCESO' || p.Estatus === 2).length;
    });

    hayPendientes = computed(() => {
        return this.pedidos().some(p => p.Estado === 'PENDIENTE' || p.Estatus === 1);
    });

    esModoMasivo = computed(() => {
        return !this.hayPendientes() && this.cantidadEnProceso() > 1;
    });

    ingresarProduccionMasiva() {
        // TC-811: llevamos el rango filtrado (fecha de entrega) al flujo masivo por query params.
        this.router.navigate(['/produccion/ingresar', 'masivo'], {
            queryParams: {
                inicio: this.fechaInicioFiltro() || null,
                fin: this.fechaFinalFiltro() || null
            }
        });
    }

    async trabajarTodo() {
        const confirmado = await this.servicioAlerta.Confirmacion(
            '¿Trabajar todos los pedidos?',
            'Se iniciará la producción de todos los pedidos pendientes del rango seleccionado.',
            'Sí, trabajar todo',
            'Cancelar'
        );
        if (!confirmado) return;
        try {
            // TC-811: solo iniciar los pedidos dentro del rango de fecha de entrega filtrado.
            const res = await this.servicioProduccion.iniciarProduccionMasiva(
                this.fechaInicioFiltro() || null,
                this.fechaFinalFiltro() || null
            );
            if (res.success) {
                this.servicioAlerta.MostrarExito(res.message);
                await this.cargarPedidos();
            }
        } catch (error: any) {
            if (error.response?.status === 404) {
                this.servicioAlerta.MostrarError('No hay pedidos pendientes para iniciar');
            } else {
                this.servicioAlerta.MostrarError(error.response?.data?.message || 'Error al iniciar producciones masivas');
            }
        }
    }

    obtenerClaseEstado(pedido: PedidoProduccion): string {
        const estado = pedido.Estado || '';
        if (estado === 'PENDIENTE') return 'estado-espera';
        if (estado === 'EN_PROCESO') return 'estado-proceso';
        if (estado === 'PENDIENTE_AUTORIZACION' || estado === 'FINALIZADO') return 'estado-finalizado';
        if (estado === 'EN_ESPERA') return 'estado-espera';
        if (estado === 'ENTREGADO') return 'estado-entregado';

        switch (pedido.Estatus) {
            case 1: return 'estado-espera';
            case 2: return 'estado-proceso';
            case 3:
            case 4: return 'estado-finalizado';
            case 5: return 'estado-espera';
            case 6: return 'estado-entregado';
            default: return '';
        }
    }

    obtenerTextoEstado(pedido: PedidoProduccion): string {
        const estado = pedido.Estado || '';
        if (estado === 'PENDIENTE') return 'En espera';
        if (estado === 'EN_PROCESO') return 'En proceso';
        if (estado === 'PENDIENTE_AUTORIZACION' || estado === 'FINALIZADO') return 'Finalizado';
        if (estado === 'EN_ESPERA') return 'En espera';
        if (estado === 'ENTREGADO') return 'Entregado';

        switch (pedido.Estatus) {
            case 1: return 'En espera';
            case 2: return 'En proceso';
            case 3:
            case 4: return 'Finalizado';
            case 5: return 'En espera';
            case 6: return 'Entregado';
            default: return 'Desconocido';
        }
    }

    async exportarExcel() {
        const XLSX = await import('xlsx');
        const datos = this.listadoFiltrado().map((p, i) => ({
            'No.': i + 1,
            'Pedido': p.CodigoPedidoProduccion,
            'No. Venta': p.NumeroVenta || 'N/A', // Añadido
            'Cliente': p.Nombre || 'Consumidor Final', // Añadido
            'Origen': p.Origen || 'Tienda',
            'Estado': this.obtenerTextoEstado(p),
            'Fecha Entrega': p.FechaEntrega
        }));
        const hoja = XLSX.utils.json_to_sheet(datos);
        const libro = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(libro, hoja, 'Pedidos');
        XLSX.writeFile(libro, `Listado_Produccion_${new Date().toISOString().split('T')[0]}.xlsx`);
    }

    abrirCrearPedido() {
        this.vista.set('crear');
    }

    ingresarProduccion(id: number) {
        this.router.navigate(['/produccion/ingresar', id]);
    }

    abrirModalPedido() {
        this.vista.set('crear');
    }

    cerrarModalPedido(refrescar: boolean) {
        this.vista.set('listado');
        if (refrescar) {
            this.cargarPedidos();
        }
    }
}
