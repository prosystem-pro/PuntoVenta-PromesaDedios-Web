import { Component, OnInit, signal, inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute, RouterModule } from '@angular/router';
import { ProduccionServicio } from '../../../Servicios/produccion.service';
import { PedidoProduccion, PedidoProduccionDetalle } from '../../../Modelos/produccion.modelo';
import { AlertaServicio } from '../../../Servicios/alerta.service';
import { Entorno } from '../../../Entorno/Entorno';

@Component({
    selector: 'app-produccion-ingresar',
    standalone: true,
    imports: [CommonModule, FormsModule, RouterModule],
    templateUrl: './produccion-ingresar.html',
    styleUrl: './produccion-ingresar.css'
})
export class ProduccionIngresar implements OnInit {
    private servicioProduccion = inject(ProduccionServicio);
    private servicioAlerta = inject(AlertaServicio);
    private router = inject(Router);
    private route = inject(ActivatedRoute);

    colorSistema = Entorno.ColorSistema;
    codigoPedido = signal<number>(0);
    codigoProduccion = signal<number>(0);
    esMasivo = signal<boolean>(false);
    // TC-811: rango de fecha de entrega heredado del listado (solo aplica al masivo).
    private fechaInicioMasivo = signal<string | null>(null);
    private fechaFinMasivo = signal<string | null>(null);
    vistaActiva = signal<'productos' | 'insumos'>('productos');
    busqueda = signal<string>('');

    // Observaciones popover
    itemConObservacion = signal<any | null>(null);

    detalles = signal<any[]>([]);
    insumos = signal<any[]>([]);

    // Nota general del pedido al guardar insumos utilizados (pedido de Walter).
    observacionInsumos = signal<string>('');

    cargando = signal(false);
    guardando = signal(false);
    insumosGuardados = signal(false);

    // TC-784: baseline para detectar cambios sin guardar y advertir al salir.
    private baselineProductos = signal<string>('');
    private baselineInsumos = signal<string>('');

    // Paginación
    paginaActual = signal(1);
    itemsPorPagina = 10;

    registrosFiltrados = computed(() => {
        const query = this.busqueda().toLowerCase().trim();
        const info = this.vistaActiva() === 'productos' ? this.detalles() : this.insumos();
        return info.filter((d: any) =>
            (d.Producto || d.NombreProducto || '')?.toLowerCase().includes(query) ||
            (d.NombreCategoriaProducto || d.Categoria || '')?.toString().toLowerCase().includes(query)
        );
    });

    totalRegistros = computed(() => this.registrosFiltrados().length);
    totalPaginas = computed(() => Math.max(1, Math.ceil(this.totalRegistros() / this.itemsPorPagina)));
    registrosPaginados = computed(() => {
        const inicio = (this.paginaActual() - 1) * this.itemsPorPagina;
        const fin = inicio + this.itemsPorPagina;
        return this.registrosFiltrados().slice(inicio, fin);
    });

    paginasVisibles = computed(() => {
        const actual = this.paginaActual();
        const total = this.totalPaginas();

        if (total <= 5) return Array.from({ length: total }, (_, i) => i + 1);

        if (actual <= 3) return [1, 2, 3, 4, '...', total];
        if (actual >= total - 2) return [1, '...', total - 3, total - 2, total - 1, total];

        return [1, '...', actual - 1, actual, actual + 1, '...', total];
    });
    rangoInicio = computed(() => this.totalRegistros() === 0 ? 0 : (this.paginaActual() - 1) * this.itemsPorPagina + 1);
    rangoFin = computed(() => Math.min(this.paginaActual() * this.itemsPorPagina, this.totalRegistros()));


    datosPedido = signal<any>({
        Nombre: '',
        FechaEntrega: ''
    });

    irAPagina(p: number) { this.paginaActual.set(p); }
    paginaAnterior() { if (this.paginaActual() > 1) this.paginaActual.update(v => v - 1); }
    paginaSiguiente() { if (this.paginaActual() < this.totalPaginas()) this.paginaActual.update(v => v + 1); }

    async ngOnInit() {
        this.route.params.subscribe(params => {
            if (params['id'] === 'masivo') {
                this.esMasivo.set(true);
            } else {
                this.codigoPedido.set(+params['id']);
            }
            // TC-811: rango de fecha de entrega para el masivo (viene por query params del listado).
            const qp = this.route.snapshot.queryParamMap;
            this.fechaInicioMasivo.set(qp.get('inicio'));
            this.fechaFinMasivo.set(qp.get('fin'));
            this.cargarDatos();
        });
    }

    async cargarDatos() {
        this.cargando.set(true);
        // El componente se reutiliza al navegar de un pedido a otro: limpiamos el estado
        // por-pedido para no arrastrar la nota ni el "guardado" (campo bloqueado) del anterior.
        this.insumosGuardados.set(false);
        this.observacionInsumos.set('');
        this.insumos.set([]);
        this.vistaActiva.set('productos');
        this.busqueda.set('');
        this.paginaActual.set(1);
        try {
            if (this.esMasivo()) {
                // TC-811: el listado masivo se acota al rango de fecha de entrega heredado.
                const res = await this.servicioProduccion.obtenerListadoPedidosTodos(this.fechaInicioMasivo(), this.fechaFinMasivo());
                if (res.success && res.data) {
                    this.detalles.set(res.data.map((d: any) => {
                        // El API (masivo) devuelve Observaciones como arreglo [{ Cantidad, Observaciones }]
                        // agrupado por producto. El modal espera { Cantidad, Producto, Comentario }.
                        const comentarios = (d.Observaciones || [])
                            .filter((o: any) => (o?.Observaciones ?? '').toString().trim())
                            .map((o: any) => ({ Cantidad: o.Cantidad, Producto: d.Producto, Comentario: o.Observaciones }));
                        return {
                            ...d,
                            CantidadProducida: d.Producido || d.Producir || 0,
                            NombreCategoriaProducto: d.Categoria,
                            NombreUnidad: d.Unidad,
                            NombreProducto: d.Producto,
                            Comentarios: comentarios,
                            // El ícono 💬 se ilumina solo si hay comentarios reales.
                            Observaciones: comentarios.length ? comentarios : null,
                        };
                    }));

                    // Insumos (estimado/utilizado) desde el API, ya con la unidad de la
                    // materia prima y la conversión aplicada (ListadoInsumosTodasProducciones).
                    await this.cargarInsumos();
                }
            } else {
                const resDetalle = await this.servicioProduccion.obtenerDetallePedido(this.codigoPedido());

                if (resDetalle.success && resDetalle.data) {
                    const { Cabecera, Detalle } = resDetalle.data;

                    if (Cabecera) {
                        this.datosPedido.set({
                            Nombre: Cabecera.NombreCliente || 'Consumidor Final',
                            FechaEntrega: Cabecera.FechaEntrega,
                            NumeroVenta: Cabecera.NumeroVenta
                        });
                        this.codigoProduccion.set(Cabecera.CodigoProduccion || 0);
                    }

                    if (Detalle) {
                        this.detalles.set(Detalle.map((d: any) => ({
                            ...d,
                            CantidadProducida: d.Producido || d.Producir || d.CantidadSolicitada || 0,
                            Comentarios: d.Comentarios || [
                                { Cantidad: d.CantidadSolicitada || d.Producir, Producto: d.Producto, Comentario: d.ObservacionesDetalle || d.Observaciones || 'Sin observaciones' }
                            ]
                        })));

                        // Insumos (estimado/utilizado) desde el API, ya con la unidad de la
                        // materia prima y la conversión aplicada (ListadoInsumosPorProduccion).
                        // Ese endpoint ya trae 'Utilizada' con lo guardado, así que no hace
                        // falta recalcular desde la receta ni sobreponer el consumo aparte.
                        await this.cargarInsumos();
                    }
                }
            }
            // TC-784: fijamos el baseline una vez cargados productos e insumos.
            this.capturarBaseline();
        } finally {
            this.cargando.set(false);
        }
    }

    // TC-784: detección de cambios sin guardar.
    private serializarProductos(): string {
        return JSON.stringify(this.detalles().map((d: any) => ({
            c: d.CodigoProducto, v: Number(d.CantidadProducida) || 0
        })));
    }
    private serializarInsumos(): string {
        return JSON.stringify(this.insumos().map((i: any) => ({
            c: i.CodigoProducto, v: Number(i.ConsumoReal) || 0
        })));
    }
    private capturarBaseline() {
        this.baselineProductos.set(this.serializarProductos());
        this.baselineInsumos.set(this.serializarInsumos());
    }
    hayCambiosSinGuardar(): boolean {
        return this.serializarProductos() !== this.baselineProductos()
            || this.serializarInsumos() !== this.baselineInsumos();
    }

    /** Redondea a 3 decimales (para limpiar colas de la conversión del API). */
    private redondear(n: any): number {
        return Math.round((Number(n) || 0) * 1000) / 1000;
    }

    async cargarInsumos() {
        // Fuente única: el API (ListadoInsumosPorProduccion / ...TodasProducciones), que
        // ya devuelve la unidad de la materia prima y Estimado/Utilizada convertidos.
        // Para un pedido se consulta por CodigoProduccion (no por CodigoPedido).
        if (!this.esMasivo() && !this.codigoProduccion()) {
            this.insumos.set([]);
            this.baselineInsumos.set(this.serializarInsumos());
            return;
        }

        this.cargando.set(true);
        try {
            let resInsumos;
            if (this.esMasivo()) {
                resInsumos = await this.servicioProduccion.obtenerListadoInsumosTodos();
            } else {
                resInsumos = await this.servicioProduccion.obtenerInsumosPedido(this.codigoProduccion());
            }

            if (resInsumos.success && resInsumos.data) {
                // El masivo devuelve un array; el de un pedido devuelve { CodigoProduccion, Insumos: [...] }.
                const listaRaw = Array.isArray(resInsumos.data) ? resInsumos.data : (resInsumos.data as any).Insumos || [];

                // Nota general guardada (cuando el API la devuelva en Observacion).
                const obs = Array.isArray(resInsumos.data) ? '' : ((resInsumos.data as any).Observacion || '');
                this.observacionInsumos.set(obs || '');

                this.insumos.set(listaRaw.map((i: any) => ({
                    ...i,
                    // Default del "Utilizado" editable: lo guardado si existe, si no el estimado.
                    // Se redondea a 3 decimales para no arrastrar colas largas de la conversión
                    // (el API ya no redondea; conserva decimales completos). 3 decimales sobran
                    // para cualquier unidad (0.001 lb ≈ 0.45 g).
                    ConsumoReal: this.redondear(i.Utilizada ?? i.Utilizado ?? i.Estimado ?? 0)
                })));

                // Si el API ya trae 'Utilizada' (no null), el consumo se guardó antes.
                const yaGuardados = listaRaw.some((i: any) =>
                    (i.Utilizada !== null && i.Utilizada !== undefined) ||
                    (i.Utilizado !== null && i.Utilizado !== undefined)
                );
                this.insumosGuardados.set(this.insumosGuardados() || yaGuardados);
            } else {
                this.insumos.set([]);
            }

            // La lista recién cargada es el baseline: no debe contar como cambio sin guardar.
            this.baselineInsumos.set(this.serializarInsumos());
        } finally {
            this.cargando.set(false);
        }
    }

    cambiarVista(vista: 'productos' | 'insumos') {
        this.vistaActiva.set(vista);
        this.busqueda.set('');
        this.paginaActual.set(1);

        if (vista === 'insumos' && this.insumos().length === 0) {
            this.cargarInsumos();
        }
    }

    mostrarObservaciones(item: any, event: Event) {
        event.stopPropagation();
        this.itemConObservacion.set(item === this.itemConObservacion() ? null : item);
    }

    async guardar() {
        if (this.vistaActiva() === 'productos') {
            await this.guardarProduccion(false);
        } else {
            await this.guardarConsumoInsumos();
        }
    }

    async guardarProduccion(finalizar: boolean = false) {
        if (finalizar && !this.insumosGuardados()) {
            this.servicioAlerta.MostrarError('Primero debe ajustar y guardar los insumos utilizados antes de abastecer');
            this.cambiarVista('insumos');
            return;
        }

        if (finalizar) {
            const confirma = await this.servicioAlerta.Confirmacion(
                '¿Confirmar Abastecimiento?',
                'Esta acción descontará el inventario de insumos y cargará los productos terminados. No se podrá revertir.',
                'Si, Abastecer',
                'Cancelar'
            );
            if (!confirma) return;
        }

        this.guardando.set(true);
        try {
            let resA;
            if (this.esMasivo()) {
                const datosAbastecerMasivo = {
                    Detalle: this.detalles().map((d: any) => ({
                        CodigoProducto: d.CodigoProducto,
                        CantidadProducida: Number(d.CantidadProducida) || 0
                    })),
                    Estatus: finalizar,
                    // TC-811: acota el abastecimiento a los pedidos del rango de fecha de entrega.
                    fechaInicio: this.fechaInicioMasivo(),
                    fechaFin: this.fechaFinMasivo()
                };
                resA = await this.servicioProduccion.abastecerPedidoMasivo(datosAbastecerMasivo);
            } else {
                const datosAbastecer = {
                    CodigoPedidoProduccion: this.codigoPedido(),
                    Detalle: this.detalles().map((d: any) => ({
                        CodigoProducto: d.CodigoProducto,
                        CantidadProducida: Number(d.CantidadProducida) || 0
                    })),
                    Estatus: finalizar
                };
                resA = await this.servicioProduccion.abastecerPedido(datosAbastecer);
            }

            if (resA.success) {
                this.capturarBaseline(); // TC-784: lo guardado deja de contar como cambio pendiente
                if (finalizar) {
                    this.servicioAlerta.MostrarExito('Pedido abastecido y finalizado correctamente');
                    this.router.navigate(['/produccion']);
                } else {
                    this.servicioAlerta.MostrarToast('Progreso guardado correctamente', 'success');
                    // No redirigimos para permitir seguir editando
                }
            } else {
                this.servicioAlerta.MostrarError(resA.message);
            }
        } catch (e: any) {
            this.servicioAlerta.MostrarError('Error al procesar producción: ' + e.message);
        } finally {
            this.guardando.set(false);
        }
    }

    async guardarConsumoInsumos() {
        this.guardando.set(true);
        try {
            const insumosFiltrados = this.insumos()
                .filter(i => Number(i.ConsumoReal) > 0)
                .map((i: any) => ({
                    CodigoProducto: +i.CodigoProducto,
                    CodigoUnidadMedida: +i.CodigoUnidadMedida,
                    Utilizada: +i.ConsumoReal
                }));

            if (!this.esMasivo() && !this.codigoProduccion()) {
                this.servicioAlerta.MostrarError('No se encontró la producción activa asociada a este pedido.');
                this.guardando.set(false);
                return;
            }

            if (insumosFiltrados.length === 0) {
                this.servicioAlerta.MostrarAlerta('Debe ingresar cantidades consumidas mayores a cero.');
                this.guardando.set(false);
                return;
            }

            let resC;
            if (this.esMasivo()) {
                const datosConsumoMasivo = {
                    Detalle: insumosFiltrados.map(i => ({ CodigoProducto: i.CodigoProducto, Utilizada: i.Utilizada })),
                    // TC-811: acota el consumo masivo a los pedidos del rango de fecha de entrega.
                    fechaInicio: this.fechaInicioMasivo(),
                    fechaFin: this.fechaFinMasivo()
                };
                resC = await this.servicioProduccion.abastecerInsumosMasivo(datosConsumoMasivo);
            } else {
                const datosConsumo = {
                    CodigoProduccion: this.codigoProduccion(),
                    Insumos: insumosFiltrados,
                    Observacion: this.observacionInsumos().trim() || null
                };
                resC = await this.servicioProduccion.registrarConsumoInsumos(datosConsumo);
            }

            if (resC.success) {
                this.servicioAlerta.MostrarExito('Consumo de insumos registrado correctamente');
                this.insumosGuardados.set(true);
                this.capturarBaseline(); // TC-784: consumo guardado ya no es cambio pendiente

                // Punto 2: Redirección automática a la vista de productos para facilitar el "Abastecer"
                this.cambiarVista('productos');
            } else {
                this.servicioAlerta.MostrarError(resC.message);
            }
        } catch (e: any) {
            this.servicioAlerta.MostrarError('Error al registrar insumos: ' + e.message);
        } finally {
            this.guardando.set(false);
        }
    }

    // TC-784: handler único del botón "Regresar" para productos e insumos.
    // Advierte si hay cambios sin guardar antes de salir de la pantalla o de la vista insumos.
    async regresar() {
        if (this.hayCambiosSinGuardar()) {
            const salir = await this.servicioAlerta.Confirmacion(
                '¿Salir sin guardar?',
                'Tiene cambios sin guardar que se perderán si sale. ¿Desea continuar?',
                'Sí, salir',
                'Cancelar'
            );
            if (!salir) return;
        }
        if (this.vistaActiva() === 'insumos') {
            this.cambiarVista('productos');
        } else {
            this.router.navigate(['/produccion']);
        }
    }
}
