import { Injectable } from '@angular/core';
import axiosInstance from './axios.config';
import { RespuestaAPI } from '../Modelos/producto.modelo';
import { CocinaPedido } from '../Modelos/cocina.modelo';

@Injectable({
    providedIn: 'root'
})
export class CocinaServicio {

    // Lista los pedidos de cocina pendientes. Responde 404 cuando no hay ninguno.
    async listar(): Promise<RespuestaAPI<CocinaPedido[]>> {
        const res = await axiosInstance.get('/cocina/venta-cocinalistado');
        return res.data;
    }

    // Marca un pedido de cocina como atendido (entregado).
    // NOTA: el descuento de insumos de receta del inventario debe hacerlo el API
    // dentro de este endpoint (hoy solo cambia el estatus).
    async entregar(codigoCocinaPedido: number): Promise<RespuestaAPI<any>> {
        const res = await axiosInstance.post('/cocina/venta-cocinaentregar', { CodigoCocinaPedido: codigoCocinaPedido });
        return res.data;
    }

    // Avisa al mesero (bocina): registra la fecha de aviso en el pedido de mesa, que
    // "Venta en mesa" pinta en verde ~20s. Si es venta de ventanilla sin mesa, el API
    // responde éxito sin actualizar nada.
    async avisarMesero(codigoCocinaPedido: number): Promise<RespuestaAPI<any>> {
        const res = await axiosInstance.post('/cocina/avisar-mesero', { CodigoCocinaPedido: codigoCocinaPedido });
        return res.data;
    }
}
